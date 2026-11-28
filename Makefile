# PwnPilot task runner — one place for the lint/test/build commands.
#
# Python tools run through `uv` (nothing needs a global install); the frontend
# runs through npm. CI calls these same targets, so "green locally" == "green in
# CI". On Windows without make, either install it (winget install ezwinports.make)
# or run the commands a target shows, by hand.

RUFF   := uvx ruff@0.17.6
PYTEST := uv run --with-requirements backend/requirements.txt --with pytest pytest
MYPY   := uv run --with-requirements backend/requirements.txt --with mypy mypy
PYDIRS := backend agent-addon

.PHONY: help install lint lint-py lint-js fmt typecheck test test-py test-js build-fe ci dev-be dev-fe

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | \
	  awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

install: ## Install frontend deps (backend deps are fetched on demand by uv)
	cd frontend && npm install

lint: lint-py lint-js ## Lint Python + frontend

lint-py: ## Ruff lint + format check (Python)
	$(RUFF) check $(PYDIRS)
	$(RUFF) format --check $(PYDIRS)

lint-js: ## oxlint (frontend)
	cd frontend && npm run lint

fmt: ## Auto-format and auto-fix Python
	$(RUFF) format $(PYDIRS)
	$(RUFF) check --fix $(PYDIRS)

typecheck: ## mypy (advisory — not a merge blocker)
	$(MYPY) $(PYDIRS)

test: test-py test-js ## Run all tests

test-py: ## pytest (backend)
	$(PYTEST) backend

test-js: ## vitest (frontend)
	cd frontend && npm run test

build-fe: ## Production build (frontend)
	cd frontend && npm run build

# --- Run the app locally (two terminals: `make dev-be` and `make dev-fe`) -----
# On Windows, `pwsh scripts/dev.ps1` launches both at once instead.
dev-be: ## Run backend (uvicorn, auto-reload) on :8800
	cd backend && uv run --with-requirements requirements.txt uvicorn app:app --host 127.0.0.1 --port 8800 --reload

dev-fe: ## Run frontend (Vite, hot-reload) on :5173
	cd frontend && npm run dev

ci: lint test build-fe ## The blocking gate CI enforces (mypy is separate/advisory)
