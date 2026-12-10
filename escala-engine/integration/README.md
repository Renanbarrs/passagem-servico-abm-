# Integração experimental PoC L2 → motor L1

Este adaptador é um experimento local e desacoplado. Ele usa apenas dados
fictícios e não altera as funções objetivo, restrições ou parâmetros
matemáticos dos dois componentes.

## Correspondência dos contratos

| Conceito | PoC L2 | Solicitação v2 do motor | Regra de integração |
|---|---|---|---|
| Identidade | `Scenario.members[*].id` e `Problem.coordinates` | `members[*].id`, `daily_marginals[*].member_id` | ID estável idêntico em todas as linhas; divergência bloqueia o fluxo. |
| Período | `Problem.days` como `date` | `period.start_date/end_date` e datas ISO diárias | Datas são comparadas antes da conversão. |
| Créditos históricos K | `historical_credits[member][role]`, derivados de `historical_services.credit` | `historical_services[*].credit` | O adaptador calcula os créditos uma única vez dos registros creditados. |
| Expectativas históricas B | `historical_expectations[member][role]`, racionais exatos | `fairness_baseline` como numerador/denominador | B não é recalculado a partir de K nem somado a E durante a preparação. Total é derivado pela soma das funções. |
| Expectativas novas E | `integer_conversion.integer_cells`, unidades Q | `expectations.daily_marginals` | Apenas as células convertidas do período novo são enviadas como E. |
| Marginais diárias q | Frações de `rational_marginals` na ordem canônica de coordenadas | Inteiros não negativos em `daily_marginals` | A reconstrução e o fluxo balanceado da PoC são reutilizados; Q precisa coincidir. |
| Histórico operacional actual | `Scenario.historical_actual`: militar/data | `historical_services[*].actual`: militar/data/função | Função é preservada no JSON v2; a projeção PoC militar/data é comparada, pois sua regra de descanso não usa função. |
| Indisponibilidades | `Scenario.unavailable` com intervalos inclusivos | `unavailabilities` com tipo e observação | Mesmas datas/IDs; campos descritivos permanecem no motor. |
| Certificação L2 | `phase_certificates`, validação independente e locks | Metadados do relatório consolidado | A geração no motor só começa com as quatro fases e as validações finais aprovadas. |
| Resultado L1 | Não se aplica | Status, cinco fases, escala e métricas CP-SAT | `OPTIMAL` exige cinco fases; uma escala `FEASIBLE` válida é somente provisória. |

O conversor inteiro reporta Q por função/data, conserva os totais por
função, mantém a identidade do total por militar e verifica limites do
CP-SAT. O carregador v2 valida novamente cobertura densa, elegibilidade,
baseline e histórico. O adaptador também valida os JSON Schemas de entrada
e saída com Draft 2020-12.

## Histórico sem dupla contabilização

Para cada registro antigo, `credit` gera K e `actual` restringe descanso.
Os valores B são entradas separadas e exatas. A saída da PoC fornece E
somente para o período novo. O motor compara `K + X` com `B + E`; não há
atualização nem persistência do baseline. O relatório por militar mostra
K, B, E, X, `X - E` e o desvio acumulado.

A PoC não armazena a função no vetor `historical_actual`, mas a função não
participa da regra de descanso. O adaptador mantém a função recebida no
registro `actual` v2 e valida a projeção militar/data utilizada pela PoC.
Datas e IDs não representáveis ou inconsistentes bloqueiam a geração; o
adaptador não inventa valores.

## Execução local pelo Portal

O Portal inicia `integration.portal_worker` como subprocesso local, com um
payload JSON validado enviado por `stdin`; o worker escreve somente o
resultado JSON em UTF-8 no `stdout`. O comando e o executável Python são
fixos no servidor; o navegador não fornece comandos, caminhos nem dados de
habilitação. O adaptador aceita apenas UUIDs, nomes de guerra iniciados por
`FICTÍCIO `, período de dez dias, modo conhecido e indisponibilidades
associadas aos militares selecionados.

Essa rota é uma simulação experimental: K e B começam explicitamente
vazios, sem importar designações locais nem consolidar baseline. A tarefa
em andamento e seu resultado não salvo ficam na memória do processo local
e se perdem se o Next.js reiniciar; após a geração, a interface permite
salvar explicitamente o resultado como rascunho experimental no PostgreSQL.
Isso não publica a escala, altera K/B oficial ou registra serviço executado.
O processo Python tem limites de tempo definidos no servidor.

O worker pode ser exercitado manualmente enviando JSON compatível por
`stdin`, mas a forma recomendada para a demonstração é a tela `/escalas`,
que exige sessão local, consulta o PostgreSQL, valida os candidatos e
acompanha o ID da tarefa.
Configure `escala-engine\\.venv314\\Scripts\\python.exe` com as dependências
do README do motor; o projeto não usa o ambiente `.venv` antigo.

## Execução local pelo adaptador

Com o ambiente Python compatível do motor e as dependências da PoC já
instaladas:

```powershell
Set-Location "C:\caminho\para\ABM\escala-engine"
.\.venv314\Scripts\python.exe -m integration.demo
```

O comando gera localmente `integration\reports\integration-demo.json`.
Esse relatório completo é uma saída reprodutível, ignorada pelo Git; os
testes e fixtures versionados são a fonte de validação. O orçamento do
motor pode ser ajustado sem mudar tolerâncias:

```powershell
.\.venv314\Scripts\python.exe -m integration.demo --motor-time-limit 120
```

As variações fictícias podem ser executadas com `--vacation` e
`--mid-period-entrant`; escolha outro caminho de saída para preservar o
relatório base. O resultado de variação também é gerado localmente e não é
versionado:

```powershell
.\.venv314\Scripts\python.exe -m integration.demo --vacation --mid-period-entrant `
  --output .\integration\reports\integration-variation.json
```

O cenário principal tem 16 militares (14 habilitados nas duas funções e
2 somente Auxiliar), 10 dias, histórico credit/actual diferente e B
heterogêneo e não nulo. Os testes exercitam separadamente férias com
retorno, ingresso no meio do período e descanso histórico.
O fixture combinado e os testes do adaptador versionados permitem repetir
esse cenário; os JSON completos de execução permanecem locais.

## Diagnóstico de J2 — Etapa 7

O arquivo
[`fixtures/etapa-7-request-v2.json`](./fixtures/etapa-7-request-v2.json)
congela o payload v2 efetivamente enviado pelo cenário principal da Etapa 6.
Ele contém 16 militares, 160 marginais diárias, Q=1.000.000, K, B,
habilitações, indisponibilidades e histórico `actual`. O SHA-256 dos bytes
do arquivo é
`38c0b3ac67c4576023a42e5af1f7f029874c7fb2cfdedec9e19d9fc980956af3`.
O teste `test_frozen_stage6_request_is_schema_valid_and_hash_pinned`
verifica hash, schema v2 e dimensões sem executar a PoC.

Reproduza uma execução independente da PoC, no PowerShell:

```powershell
Set-Location "C:\caminho\para\ABM\escala-engine"
.\.venv314\Scripts\python.exe -m abm_schedule_engine.cli `
  .\integration\fixtures\etapa-7-request-v2.json `
  --time-limit 120 `
  --output .\integration\reports\etapa-7-reproduction.json
```

J1 foi certificada em 2.000.000 unidades (2,0 na escala fracionária).
J2 não foi certificada em 30, 60 ou 120 s: o candidato permaneceu
12.328.866 unidades (12,328866), enquanto o bound após 120 s foi
12.059.044 (gap 269.822; 2,19%). As fases J3, J4 e P8 ficaram `NOT_RUN`.
Os relatórios com medições originais, posteriores à redução de domínios,
experimentos controlados e busca por uma melhoria estrita estão em
`integration\reports\etapa-7-*.json`.

A única otimização mantida usa, para cada militar e métrica acumulada, o
máximo de datas que pode ser selecionado com separação mínima de quatro
dias e sem conflito com histórico `actual`. Para o fixture, o somatório
dos limites superiores das 48 variáveis acumuladas caiu de 494.000.000
para 152.270.272 (69,2%); o máximo passou de 11.000.000 para 4.130.454.
O modelo J2 permaneceu com 444 variáveis, 690 restrições e 32 termos no
objetivo. O candidato não mudou e a certificação não foi obtida; portanto,
os benchmarks não demonstram uma redução de tempo de execução.

Expectativas uniformes controladas certificaram J2 rapidamente, mas
representam outro problema e não substituem E da PoC. Zerar todo o
histórico no contrato atual remove também `actual` e altera descanso.
Nenhum grupo de militares foi considerado intercambiável: suas
habilitações, K/B, marginais ou histórico não são idênticos. A formulação
epigráfica de valores absolutos foi pior e não foi adotada. Remover o lock
de J1 produziu J2 candidato menor apenas com J1=3,715398, violando a
prioridade lexicográfica.

Uma busca de 120 s com lock J1=2 e cutoff estrito J2≤12,328865 não
encontrou uma escala e terminou `UNKNOWN`. Isso não prova que tal escala
não exista; tampouco permite chamar o candidato atual de ótimo J2. A
distribuição com três serviços para A01 e D01 é coerente com seus K, B e
E; a tabela individual e os valores exatos estão em
`integration\reports\etapa-7-justice-diagnosis.json`.

## Limites

O certificado L2 é numérico/toleranciado conforme a política vigente,
não uma prova racional simbólica. A escala L1 só é integralmente
certificada quando as cinco fases retornam `OPTIMAL`. O relatório marca
solução operacional válida de `FEASIBLE` como provisória. Nenhuma
expectativa/baseline é consolidada. A chamada experimental do Portal não
representa integração de produção: permanece restrita ao desenvolvimento
local, sem autenticação institucional, persistência de tarefas, publicação
ou histórico contínuo de escalas.
