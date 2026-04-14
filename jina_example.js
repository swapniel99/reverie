import {
    AutoTokenizer,
    CLIPTextModelWithProjection,
    CLIPVisionModelWithProjection,
    RawImage,
    Tensor,
    dot,
    softmax
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

const DOM = {
    dropZone: document.getElementById('drop-zone'),
    fileInput: document.getElementById('file-input'),
    imagePreview: document.getElementById('image-preview'),
    uploadContent: document.getElementById('upload-content'),
    labelsInput: document.getElementById('labels-input'),
    classifyBtn: document.getElementById('classify-btn'),
    btnText: document.querySelector('.btn-text'),
    btnLoader: document.getElementById('btn-loader'),
    resultsContainer: document.getElementById('results-container'),
    progressBars: document.getElementById('progress-bars')
};

// Jina CLIP image preprocessing constants (from preprocessor_config.json)
const IMAGE_SIZE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];

/**
 * Manually preprocess an image into a pixel_values tensor.
 * Replicates what JinaCLIPImageProcessor does:
 *   1. Resize shortest side to IMAGE_SIZE (bicubic) then center-crop to IMAGE_SIZE x IMAGE_SIZE
 *   2. Normalize with MEAN/STD
 *   3. Return shape [1, 3, H, W] float32 tensor
 */
async function preprocessImage(blobUrl) {
    const image = await RawImage.read(blobUrl);

    // Resize so shortest side = IMAGE_SIZE, then center-crop to IMAGE_SIZE x IMAGE_SIZE
    const resized = await image.resize(IMAGE_SIZE, IMAGE_SIZE);
    const rgb = resized.rgb(); // ensure 3-channel

    const { data, width, height } = rgb;
    // data is Uint8ClampedArray in HWC order (R,G,B per pixel)

    const float32 = new Float32Array(3 * height * width);

    for (let i = 0; i < height * width; i++) {
        const r = data[i * 3] / 255;
        const g = data[i * 3 + 1] / 255;
        const b = data[i * 3 + 2] / 255;

        // CHW layout expected by ONNX vision model
        float32[0 * height * width + i] = (r - MEAN[0]) / STD[0];
        float32[1 * height * width + i] = (g - MEAN[1]) / STD[1];
        float32[2 * height * width + i] = (b - MEAN[2]) / STD[2];
    }

    return new Tensor('float32', float32, [1, 3, height, width]);
}

let models = { tokenizer: null, text_model: null, vision_model: null };
let device = null;
let currentImageBlobUrl = null;

async function initModels() {
    const model_id = 'jinaai/jina-clip-v1';
    device = navigator.gpu ? 'webgpu' : 'wasm';
    try {
        models.tokenizer = await AutoTokenizer.from_pretrained(model_id);
        models.text_model = await CLIPTextModelWithProjection.from_pretrained(model_id, { dtype: 'q4', device });
        models.vision_model = await CLIPVisionModelWithProjection.from_pretrained(model_id, { dtype: 'q4', device });

        DOM.btnText.textContent = 'Classify Image';
        DOM.btnLoader.style.display = 'none';

        const badge = document.getElementById('device-badge');
        badge.textContent = device === 'webgpu' ? '⚡ WebGPU' : 'WASM';
        badge.className = `device-badge ${device}`;
        badge.hidden = false;

        if (currentImageBlobUrl) {
            DOM.classifyBtn.disabled = false;
        }
    } catch (error) {
        console.error("Error loading models:", error);
        DOM.btnText.textContent = 'Error loading model';
        DOM.btnLoader.style.display = 'none';
    }
}

// Handle Drag & Drop
DOM.dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    DOM.dropZone.classList.add('drag-over');
});

DOM.dropZone.addEventListener('dragleave', e => {
    e.preventDefault();
    DOM.dropZone.classList.remove('drag-over');
});

DOM.dropZone.addEventListener('drop', e => {
    e.preventDefault();
    DOM.dropZone.classList.remove('drag-over');
    if (e.dataTransfer.files.length > 0) {
        handleFile(e.dataTransfer.files[0]);
    }
});

DOM.dropZone.addEventListener('click', () => {
    DOM.fileInput.click();
});

DOM.fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
        handleFile(e.target.files[0]);
    }
});

function handleFile(file) {
    if (!file.type.startsWith('image/')) {
        alert('Please upload an image file');
        return;
    }

    if (currentImageBlobUrl) {
        URL.revokeObjectURL(currentImageBlobUrl);
    }

    currentImageBlobUrl = URL.createObjectURL(file);
    DOM.imagePreview.src = currentImageBlobUrl;
    DOM.imagePreview.hidden = false;
    DOM.uploadContent.hidden = true;

    if (models.text_model) {
        DOM.classifyBtn.disabled = false;
    }
}

// Perform Classification
DOM.classifyBtn.addEventListener('click', async () => {
    if (!currentImageBlobUrl || !models.text_model) return;

    const labelsText = DOM.labelsInput.value.trim();
    if (!labelsText) {
        alert("Please enter some labels to test against.");
        return;
    }

    // Prepare UI for processing
    DOM.classifyBtn.disabled = true;
    DOM.btnText.textContent = 'Processing...';
    DOM.btnLoader.style.display = 'inline-block';
    DOM.resultsContainer.hidden = true;

    try {
        // Preprocess image manually (AutoProcessor doesn't support JinaCLIPImageProcessor)
        const pixel_values = await preprocessImage(currentImageBlobUrl);
        const { image_embeds } = await models.vision_model({ pixel_values });
        const normalized_image_embeds = image_embeds.normalize().tolist()[0];

        // Process Text
        const texts = labelsText.split(',').map(s => s.trim()).filter(s => s.length > 0);
        const text_inputs = models.tokenizer(texts, { padding: true, truncation: true, max_length: 512 });
        const { text_embeds } = await models.text_model(text_inputs);
        const normalized_text_embeds = text_embeds.normalize().tolist();

        // Calculate Probabilities (cosine similarity scaling)
        const probabilities = softmax(normalized_text_embeds.map(y => 100 * dot(normalized_image_embeds, y)));

        displayResults(texts, probabilities);
    } catch (error) {
        console.error("Classification error:", error);
        alert("An error occurred during classification. See console.");
    } finally {
        DOM.classifyBtn.disabled = false;
        DOM.btnText.textContent = 'Classify Image';
        DOM.btnLoader.style.display = 'none';
    }
});

function displayResults(texts, probabilities) {
    const results = texts.map((text, i) => ({
        label: text,
        score: probabilities[i]
    })).sort((a, b) => b.score - a.score);

    DOM.progressBars.innerHTML = '';

    results.forEach(res => {
        const pct = (res.score * 100).toFixed(1);
        const html = `
            <div class="progress-item">
                <div class="progress-header">
                    <span class="progress-label">${res.label}</span>
                    <span class="progress-value">${pct}%</span>
                </div>
                <div class="progress-track">
                    <div class="progress-fill" style="width: 0%"></div>
                </div>
            </div>
        `;
        DOM.progressBars.insertAdjacentHTML('beforeend', html);
    });

    DOM.resultsContainer.hidden = false;

    // Trigger animations
    requestAnimationFrame(() => {
        setTimeout(() => {
            const fills = DOM.progressBars.querySelectorAll('.progress-fill');
            fills.forEach((fill, i) => {
                fill.style.width = `${(results[i].score * 100).toFixed(1)}%`;
            });
        }, 50);
    });
}

// Start Initialization
initModels();
