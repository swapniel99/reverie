.PHONY: install dev build lint typecheck test test-e2e test-bench clean

install:
	pnpm install

dev:
	pnpm dev

build:
	pnpm build

lint:
	pnpm lint

pretty:
	pnpm prettier --write .

typecheck:
	pnpm typecheck

test:
	pnpm test

test-e2e:
	pnpm test:e2e

test-bench:
	pnpm test:bench

clean:
	rm -rf dist node_modules reverie.zip
