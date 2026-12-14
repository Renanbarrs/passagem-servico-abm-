# Verificação local e CI

O workflow [`../.github/workflows/ci.yml`](../.github/workflows/ci.yml) roda em
`push` e `pull_request`, com
permissão somente de leitura do conteúdo do repositório. Ele separa as
verificações Web, PostgreSQL de integração e Python. As execuções antigas da
mesma branch/PR são canceladas; cada job tem limite de tempo.

## Aplicação Web

Execute os comandos dentro de `passagem-servico-abm` no PowerShell:

```powershell
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test:domain
npm.cmd run build
```

`test:domain` descobre, ordena e lista os arquivos `*.test.*` nas raízes
`src`, `tests` e `scripts`, ignorando diretórios e arquivos de integração. O
typecheck usa `tsc --noEmit`. O CI não usa cache de npm e instala exatamente
o que está registrado no lockfile.

## Integração PostgreSQL

Com o PostgreSQL local já configurado e disponível, execute:

```powershell
npm.cmd run test:integration
```

Os testes existentes exigem `DATABASE_URL` em `portal_abm_dev`, em loopback.
Cada suíte cria schemas temporários com dados fictícios e os remove ao final.
No GitHub Actions, o job usa um serviço PostgreSQL descartável, credenciais de
teste não secretas e uma configuração `.env.local` temporária removida mesmo
quando os testes falham. O bootstrap CI-only exige `CI=true`, a flag
`ABM_CI_INTEGRATION_BOOTSTRAP=true`, loopback, o nome `portal_abm_dev` e um
schema `public` vazio; cria apenas tabelas vazias de baseline para as
verificações de contagem existentes. As migrações dos testes são aplicadas
somente aos schemas temporários criados pelas suítes. Nenhum banco local ou
remoto do usuário é usado.

## Motor, PoC e adaptador Python

O workspace Python é travado por [`../escala-engine/uv.lock`](../escala-engine/uv.lock),
que cobre o motor e a PoC. O adaptador usa os dois pacotes instalados. Requer
Python 3.14.10 e `uv` 0.13.6. No PowerShell:

```powershell
Set-Location 'C:\caminho\para\ABM\escala-engine'
$env:UV_PROJECT_ENVIRONMENT = Join-Path $env:TEMP 'abm-python-ci'
uv sync --python 3.14.10 --locked --all-packages --all-extras --no-cache
uv run --python 3.14.10 --locked --all-packages --all-extras python -m pytest tests
uv run --python 3.14.10 --locked --all-packages --all-extras python -m pytest fairness-poc/tests
uv run --python 3.14.10 --locked --all-packages --all-extras python -m pytest integration/tests
```

O CI instala a mesma versão de `uv`, verifica o lock e executa as três suítes
separadamente sem depender dos ambientes virtuais do computador do usuário.
