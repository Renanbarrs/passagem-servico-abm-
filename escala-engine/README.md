# Motor de Escalas ABM

Motor independente em Python para gerar, com Google OR-Tools CP-SAT, uma
prévia global das vagas de Auxiliar de Dia e Condutor. O Oficial de Dia
não é gerado pelo motor e continua sendo uma designação manual no Portal.

O pacote do motor continua sem acesso direto a banco de dados,
autenticação ou calendário. O Portal já o chama por um adaptador local
experimental, descrito em [`integration/README.md`](./integration/README.md).
Esse fluxo de desenvolvimento pode criar tarefas em memória e, por ação
explícita, salvar o resultado como rascunho experimental no PostgreSQL do
Portal. Não publica escala, altera K/B oficial nem representa um backend
institucional. Use somente os dados fictícios deste diretório.

## Requisitos

- Python 3.10 a 3.14.
- Google OR-Tools (`ortools`) para CP-SAT.
- `pytest` para testes automatizados.

Python 3.15 não está dentro da faixa declarada pelo pacote: na versão do
OR-Tools consultada, não havia wheel para Windows/Python 3.15. O
`pyproject.toml` limita a faixa para que uma instalação incompatível seja
recusada claramente. Python 3.12 é a versão sugerida nestas instruções;
Python 3.14 também pode ser usado se estiver instalado.

As dependências são isoladas em um ambiente virtual local. No PowerShell,
primeiro entre na pasta `escala-engine` e confirme que o launcher
seleciona a versão desejada. Só execute a criação do ambiente se o
primeiro comando mostrar Python 3.12:

```powershell
Set-Location 'C:\Users\DEN CFAE\OneDrive\Documentos\SD R. Sousa\ABM\escala-engine'
py -3.12 --version
py -3.12 -m venv .venv312
.\.venv312\Scripts\python.exe --version
.\.venv312\Scripts\python.exe -m pip install --upgrade pip
.\.venv312\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv312\Scripts\python.exe -m pytest
```

O resultado de `py -3.12 --version` deve mostrar Python 3.12, e a versão
do ambiente criado também deve ser 3.12. Se `py` não reconhecer a opção
`-3.12`, não reutilize um ambiente criado com Python 3.15 nem altere a
política de execução do Windows. No VS Code, escolha um interpretador
Python 3.12 instalado com **Python: Select Interpreter** e use o caminho
completo desse `python.exe` para criar um ambiente novo:

```powershell
& 'C:\caminho\para\Python312\python.exe' -m venv .venv312
.\.venv312\Scripts\python.exe --version
.\.venv312\Scripts\python.exe -m pip install --upgrade pip
.\.venv312\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv312\Scripts\python.exe -m pytest
```

Substitua `C:\caminho\para\Python312\python.exe` pelo caminho que o VS
Code mostrar para o interpretador 3.12. O nome `.venv312` evita
reaproveitar acidentalmente uma `.venv` criada com outra versão; os
ambientes virtuais são ignorados pelo Git.

## Executar testes

```powershell
.\.venv312\Scripts\python.exe -m pytest
```

Os testes verificam regras da escala, dados fictícios, critérios de
crédito e casos inviáveis. O solver é configurado com uma thread e seed
fixa para tornar as execuções reproduzíveis sempre que o limite permitir.

## Gerar JSON

Dentro da pasta `escala-engine`, usando o executável do ambiente virtual:

```powershell
.\.venv312\Scripts\abm-schedule.exe .\examples\request-fictitious-10-days.json `
  --output .\examples\result-fictitious-10-days.json
```

Ou usando o módulo, dentro desta pasta:

```powershell
.\.venv312\Scripts\python.exe -m abm_schedule_engine.cli .\examples\request-fictitious-10-days.json
```

Status possíveis:

- `OPTIMAL`: solução válida e ótimo provado.
- `FEASIBLE`: solução válida encontrada, sem prova de otimalidade antes do limite.
- `INFEASIBLE`: o CP-SAT provou que as restrições não podem ser atendidas.
- `UNKNOWN`: limite atingido sem solução válida e sem prova de inviabilidade.
- `MODEL_INVALID`: dados numéricos ou modelo fora dos limites seguros.

Somente `OPTIMAL` e `FEASIBLE` incluem designações. Resultados sem solução
não apresentam uma escala parcial como se fosse válida.

## Contrato JSON

Veja [generation-request.schema.json](./schemas/generation-request.schema.json),
[generation-result.schema.json](./schemas/generation-result.schema.json) e
o exemplo fictício de [entrada](./examples/request-fictitious-10-days.json).
As datas usam ISO `YYYY-MM-DD`; início e fim são inclusivos.

### Histórico e créditos

Cada serviço anterior separa:

- `credit`: data, função e militar originalmente escalado, usados para
  contar o crédito de justiça.
- `actual`: data, função e militar que efetivamente executou, usados
  para impor o descanso mínimo.

Assim, venda e permuta não transferem créditos, mas a pessoa que
efetivamente serviu continua sujeita ao descanso. A entrada contém
expectativas históricas acumuladas (`fairness_baseline`) como frações
exatas. Elas devem ser calculadas a partir das oportunidades reais
anteriores, excluindo indisponibilidade, inatividade e dias anteriores à
entrada na escala. O motor não inventa esse histórico se os dados não
forem enviados.

### Restrições implementadas

- Uma vaga de Auxiliar e uma de Condutor por data.
- O mesmo militar não ocupa as duas funções no mesmo dia.
- Condutor também deve estar habilitado a Auxiliar; Auxiliar-apenas não
  pode ser Condutor.
- Respeito a status ativo, data de entrada e indisponibilidades inclusivas.
- Pelo menos três dias completos livres: datas de serviços separadas por
  no mínimo quatro dias, inclusive entre funções distintas.
- Descanso histórico baseado em quem efetivamente executou o serviço.

### Expectativas aprovadas como entrada

O contrato v2 recebe as expectativas diárias explicitamente; o motor não
calcula oportunidades por contagem de efetivo nem chama a PoC. O objeto
`expectations` contém `scale` e uma linha para cada combinação de data e
militar, com `auxiliary_units` e `driver_units`. O exemplo usa `scale =
1000000`, mas a escala é um inteiro configurável pela entrada.

Para cada data e função, as unidades somam exatamente a escala quando há
militares elegíveis; quando não há elegíveis, a soma deve ser zero e o
modelo reportará inviabilidade para a vaga. Cada marginal deve ser zero
para pessoa inelegível, e o total diário individual das duas funções não
pode exceder a escala. As expectativas acumuladas `E(i,r)` e semanais
são derivadas por soma das células diárias, sem arredondamentos
independentes. O total diário, semanal e acumulado é sempre a soma exata
das funções.

O `fairness_baseline` continua contendo expectativas históricas exatas
como frações, mas agora o validador exige
`expected_total = expected_auxiliary + expected_driver`. Créditos
históricos `K` são contados de `credit`; descanso usa `actual`. O CP-SAT
usa como escala inteira comum o mínimo múltiplo comum entre a escala das
marginais diárias e os denominadores históricos. Qualquer escala ou
limite de objetivo que exceda a faixa segura é rejeitado como
`MODEL_INVALID`, sem arredondar.

### Cinco fases lexicográficas L1

O motor resolve as fases em sequência, usando um único modelo de
restrições duras e um limite global de tempo:

1. **Justiça total acumulada:** soma dos desvios absolutos de
   `K(i,T) + X(i,T)` em relação a `B(i,T) + E(i,T)`.
2. **Justiça acumulada por função:** soma dos desvios absolutos de Auxiliar
   e Condutor em relação aos seus baselines e expectativas.
3. **Justiça total semanal:** soma, por pessoa e semana civil, dos desvios
   entre designações totais e marginais totais. A semana é segunda a
   domingo; semanas parciais incluem apenas datas do período.
4. **Justiça semanal por função:** soma dos desvios por pessoa, semana e
   função.
5. **Preferência de espaçamento:** minimiza a soma de
   `max(0, 8 - distância_em_dias)` entre pares de novos serviços e entre
   `actual` histórico e um novo serviço. Pares históricos entre si não são
   penalizados.

Depois de cada fase `OPTIMAL`, o valor inteiro ótimo é fixado por uma
igualdade CP-SAT antes da fase seguinte. Não há soma ponderada entre
prioridades. A regra dura continua exigindo quatro dias entre serviços;
a preferência de oito dias não relaxa essa regra e não concede bônus por
retorno de férias ou indisponibilidade.

Cada fase registra status, objetivo candidato, bound, tempo e, somente
quando `OPTIMAL`, o ótimo certificado. Se uma fase for `FEASIBLE`, as
fases posteriores não são executadas e a escala é provisória. Se uma
fase posterior retornar `UNKNOWN`, uma escala válida da fase anterior
pode ser mantida como provisória. `last_certified_phase` identifica o
último ótimo provado. O resultado geral só é `OPTIMAL` quando as cinco
fases terminam `OPTIMAL`. Limites de tempo e tolerâncias não são
relaxados automaticamente.

O contrato da solicitação e do resultado passou para schema version 2.
O resultado `solver.phase_statuses` enumera as cinco fases;
`solver.phase_results` contém seus registros. `objective` inclui os
componentes `J1_total_accumulated`, `J2_functions_accumulated`,
`J3_total_weekly`, `J4_functions_weekly` e `P8`, além dos
desvios para relatório.

### Modo operacional provisório

O padrão continua sendo `mode="certified"`: a primeira fase não
certificada interrompe a sequência, sem alterar a política anterior. O
modo opcional `mode="operational_provisional"` usa um segundo orçamento
independente (`operational_time_seconds`, 10 s por padrão) para tentar as
fases posteriores à primeira não certificada. Esse orçamento total é
repartido entre as fases heurísticas ainda disponíveis, para que J3, J4
e P8 tenham oportunidade de execução em vez de uma única fase consumir
toda a continuação.

A continuação fixa cada objetivo anterior ao maior valor já observado,
com igualdade para objetivos certificados e limite superior para
objetivos provisórios. Cada fase posterior não pode piorar nenhum desses
limites. Antes de substituir a solução vigente, o motor verifica
independentemente cobertura de vagas, elegibilidade, ausência de dupla
designação e descanso histórico e entre serviços. Se a busca heurística
não encontrar ou não validar uma candidata, mantém a última escala
válida.

A saída continua com status global `FEASIBLE` quando há uma escala não
certificada. Os status da sequência matemática permanecem em
`phase_statuses`; tentativas adicionais são registradas separadamente em
`heuristic_phase_statuses` e `heuristic_phase_results` com prefixo
`HEURISTIC_`, `certified_optimum: null` e escopo de busca limitado ao
subproblema. `last_certified_phase` conta somente o prefixo de fases
estritamente `OPTIMAL`. Assim, uma solução heurística nunca é apresentada
como ótimo lexicográfico, mesmo que o CP-SAT tenha encerrado uma
subbusca com `OPTIMAL`.

Exemplo PowerShell com o fixture congelado da Etapa 7:

```powershell
.\.venv314\Scripts\python.exe -m abm_schedule_engine.cli `
  .\integration\fixtures\etapa-7-request-v2.json `
  --time-limit 30 `
  --mode operational_provisional `
  --operational-time-limit 10 `
  --output .\integration\reports\operational-provisional.json
```

### Diagnóstico e interpretação de resultados

`solver.phase_statuses` sempre nomeia as cinco fases; as fases que não
começaram aparecem como `NOT_RUN`. Cada entrada executada em
`solver.phase_results` informa:

- status, tempo de resolução CP-SAT e tempo de preparação desde a fase
  anterior;
- orçamento global restante imediatamente antes de chamar o CP-SAT;
- variáveis e restrições presentes no modelo naquela fase;
- variáveis de desvio da justiça, variáveis `duty`, pares de espaçamento,
  termos do objetivo e quantidade de variáveis cobertas pelo hint;
- objetivo candidato, melhor bound, gap absoluto/relativo e ótimo
  certificado, quando existente;
- branches e conflicts do CP-SAT.

`model_build_seconds` é o tempo inicial de construção até a primeira
resolução; nas fases seguintes, `phase_results[*].model_build_seconds`
mede a preparação entre chamadas, incluindo lock, hints e validação.
`wall_time_seconds` no nível superior cobre a sequência certificada e,
quando habilitada, a continuação operacional; `total_optimization_seconds`
soma também a construção inicial. `max_time_seconds` é o orçamento da
sequência certificada; `operational_time_seconds` é um orçamento adicional
e separado, repartido entre as tentativas heurísticas. A construção
inicial é medida à parte e não é descontada do orçamento certificado. Os
gaps são diagnósticos e nunca substituem o requisito de status `OPTIMAL`.

Os limites superiores das variáveis de desvio acumulado usam o maior
número de datas que ainda pode ser selecionado respeitando o descanso
histórico e o intervalo mínimo entre serviços. A seleção gulosa das datas
em ordem crescente é máxima para esse espaçamento uniforme; o limite
reduz apenas o domínio da variável, sem remover escalas válidas nem
alterar qualquer objetivo ou lock.

O motor mantém uma thread, seed `0` e a busca/presolve padrão do
OR-Tools; `max_time_seconds` é configurável por chamada e permanece em
30 segundos por padrão. O tempo de construção inicial é registrado à
parte. Cada fase posterior recebe como hint uma solução válida da fase
anterior. As variáveis auxiliares de espaçamento (`duty` e pares
próximos) só são incluídas ao iniciar P8; isso não muda o conjunto de
designações nem os objetivos anteriores. Pares próximos são modelados
por `min(duty_1, duty_2)`, equivalente ao AND das duas designações
diárias.

`OPTIMAL` significa que as cinco fases foram provadas. `FEASIBLE`
significa que existe uma escala operacional válida, mas a fase indicada
por `phase_statuses` ainda não foi certificada; `last_certified_phase`
e os locks anteriores continuam válidos. Um `UNKNOWN` sem solução não
inclui designações. Quando `UNKNOWN` ocorre depois de uma fase
certificada, o motor conserva a última solução válida e a apresenta como
`FEASIBLE`, sem atribuir um ótimo à fase interrompida. `INFEASIBLE` e
`MODEL_INVALID` não incluem escala. A presença de assignments não deve
ser interpretada como prova lexicográfica.

### Contrato v2: campos e validações

A solicitação usa datas ISO e contém:

- `members`: IDs estáveis, nomes snapshot, estado ativo, habilitações e
  data de ingresso;
- `unavailabilities`: intervalos inclusivos por militar;
- `expectations.scale` (`Q`) e `daily_marginals`: exatamente uma linha
  por militar/data, com `auxiliary_units` e `driver_units` inteiros não
  negativos. Cada função soma `Q` por data quando existe elegível e zero
  quando não existe; a soma individual diária das funções não excede
  `Q`. O valor padrão demonstrativo é `Q = 10^6`, não uma constante
  institucional;
- `fairness_baseline`: expectativas históricas `B(i,r)` como frações
  exatas `{numerator, denominator}`. `expected_total` deve ser exatamente
  a soma das expectativas das duas funções;
- `historical_services`: cada registro separa `credit` (pessoa/função que
  recebe o crédito de justiça `K`) e `actual` (pessoa/data efetiva usada
  para descanso). Venda ou permuta não transfere o crédito, mas o
  executor efetivo continua sujeito ao descanso.

O validador Python é a autoridade para regras que o JSON Schema não
consegue expressar sozinho, como cobertura densa das marginais,
conservação por função/data, elegibilidade e soma exata do baseline. O
schema também limita inteiros à faixa segura adotada pelo CP-SAT. A
escala de objetivo é o mínimo múltiplo comum de `Q` e dos denominadores
do baseline; não há arredondamento silencioso. Os totais semanais e
acumulados são derivados somando as células diárias inteiras/exatas.

A resposta contém a escala por data, os desvios detalhados, os cinco
objetivos como frações exatas e os metadados do solver/fases. `P8` é um
inteiro de penalidade em dias; os quatro objetivos de justiça são
reportados como frações após remover a escala inteira comum. A saída
mantém `officer_of_day: null`, pois Oficial de Dia não é uma função
gerada por este motor. Testes validam a solicitação e respostas
serializadas com os JSON Schemas Draft 2020-12.

### Contrato e integração experimental com a PoC

O pacote principal do motor continua sem importação da PoC. O adaptador
local em `integration/` exercita um mapeamento experimental. A conversão
inteira validada é mapeada assim: `integer_conversion.scale` para
`expectations.scale`; cada célula `(member_id, date, role)` de
`integer_conversion.integer_cells` vira a unidade correspondente em
`daily_marginals` (`auxiliary_units` ou `driver_units`). A camada
integradora deve expandir todas as combinações militar/data, inclusive
com zero, e validar de novo conservação, soma diária e elegibilidade
conforme o schema v2. A escala candidata `10^6` da PoC e do exemplo é
experimental; deve ser preservada no payload e não inferida.

Essa conversão só deve ser considerada após a PoC marcar todos os
estágios certificados, mistura racional válida, conversão operacional
válida e `conversion_preserves_objectives == true`. A certificação L2 da
PoC não certifica os objetivos L1 do motor: o motor ainda precisa
resolver suas próprias cinco fases.

Os seguintes dados precisam vir da fonte mestre e coincidir com a
instância usada para calcular as marginais: IDs/habilitações/estado/data
de ingresso, indisponibilidades, expectativas históricas exatas
`B(i,r)`, créditos históricos `K` e os executores/datas `actual`.
No cenário experimental, B é passado explicitamente aos dois componentes
e comparado no snapshot antes de ser serializado como
`fairness_baseline`; K é derivado uma única vez de `credit`. Em integrações
futuras, não copiar `historical_expectations` sem confirmar período,
política e proveniência. A contagem `historical_credits` da PoC não
substitui o registro de serviços separado em `credit`/`actual`.

O comando da integração gera localmente um relatório fictício completo,
ignorado pelo Git, com os quatro certificados L2, mistura/conversão e
validações, JSON v2, resposta L1, escala e justiça por militar. A PoC
também expõe tempos opcionais de geração de colunas, reconstrução racional
e conversão inteira nesse relatório.

Para auditoria futura, guardar ao lado do JSON v2 (não como campos extras
da solicitação) o certificado PoC com `formula_version`,
`input_sha256`, configuração, versões dos solvers, certificados de fase,
pesos/mistura racional, relatório de conversão, validações independentes
e verificação de drift. O hash deve identificar exatamente a solicitação
v2 e o snapshot de elegibilidade usado. Até existir fonte autoritativa
para esses dados, o adaptador continua experimental e ambos os pacotes
principais permanecem independentes, usando somente dados fictícios.

### Laboratório de continuidade (três dezenas)

`integration/continuity.py` executa três períodos consecutivos de dez dias
com uma turma sintética própria, sem PostgreSQL. Cada resultado válido tem
seu encerramento simulado em memória antes de a próxima geração receber K
(créditos e execuções históricas) e B (expectativas exatas) separados.
Repetir um fechamento idêntico é ignorado; conteúdo diferente para a mesma
dezena é rejeitado. Uma fase L2 sem certificado interrompe a sequência sem
alterar o histórico.

O experimento inclui um cenário com férias, ingresso posterior e tentativas
de venda, permuta e substituição médica, sempre sujeitas às regras de
habilitação, descanso e indisponibilidade. Essas operações ilustram regras
aprovadas, mas não constituem autorização, publicação nem execução oficial.
Os resultados continuam provisórios quando L1 não prova ótimo; o modo
operacional não contorna a certificação das quatro fases L2.

Para evitar que CLARABEL retorne `optimal_inaccurate` na última fase do
histórico acumulado, somente este laboratório configura a tolerância interna
do mestre em `1e-8` (o padrão permanece `1e-9`). Isso não altera objetivos,
locks, tolerâncias de certificação ou validadores independentes. A execução
do laboratório registra a configuração em cada entrada da PoC.

O Portal apresenta o laboratório em `/escalas`. Para reproduzi-lo diretamente
no PowerShell, dentro de `escala-engine`:

```powershell
.\.venv314\Scripts\python.exe -m integration.run_continuity `
  --start-date 2026-11-13 `
  --scenario changes `
  --mode operational_provisional `
  --output .\integration\reports\continuity-changes.json
```

O arquivo de saída é um relatório da simulação local; não o importe como
histórico operacional ou baseline.

### Diagnóstico de desempenho e benchmarks da Etapa 5

Os benchmarks usam a mesma entrada fictícia em todas as rodadas: início
em 2026-10-01, todos ativos e habilitados para Auxiliar, aproximadamente
75% habilitados também para Condutor, sem indisponibilidades nem
histórico, baseline histórico zero, marginais diárias uniformes
determinísticas e `Q = 10^6`. Foi mantida uma thread, seed `0` e busca
automática padrão do CP-SAT. A comparação inicial foi uma execução por
cenário com o código anterior; depois da mudança foram feitas três
repetições com o limite de 30 s. Os limites de 60/120 s são uma rodada
exploratória separada, não uma comparação de velocidade com o limite de
30 s.

| Cenário | Antes: 30 s | Depois: 30 s (3 repetições) | Depois: 60 s | Depois: 120 s |
|---|---|---|---|---|
| 16 militares / 10 dias | `OPTIMAL`, 2,74 s | `OPTIMAL`, 2,42–2,58 s | `OPTIMAL`, 2,74 s | `OPTIMAL`, 2,58 s |
| 16 / 20 | `FEASIBLE`, J2 gap 186.640 (1,65%) | `FEASIBLE`, J2 gap 227.560 (2,01%) | `FEASIBLE`, J2 gap 227.560 (2,01%) | `FEASIBLE`, J2 gap 186.640 (1,65%) |
| 20 / 10 | `FEASIBLE`, J4 gap 638.404 (2,29%) | `FEASIBLE`, J4 gap 1.025.632–1.039.780 (3,68–3,73%) | `OPTIMAL`, 37,53 s | `OPTIMAL`, 36,66 s |
| 30 / 10 | `FEASIBLE`, J2 gap 1.031.500 (4,25%) | `FEASIBLE`, J2 gap 1.235.460 (5,10%) | `FEASIBLE`, J2 gap 1.187.540 (4,90%) | `FEASIBLE`, J2 gap 962.740 (3,97%) |

Em todas as repetições de 30 s, as soluções devolvidas passaram uma
verificação independente de vagas, uma função por militar/data,
habilitação, ingresso e intervalo mínimo de quatro dias. `OPTIMAL`
certificou todas as fases; os demais resultados preservaram somente os
ótimos indicados por `last_certified_phase`. As três repetições mantiveram
os mesmos candidatos principais; o bound de J4 no cenário 20/10 variou
em aproximadamente 14 mil unidades inteiras. A rodada anterior contém
uma execução por cenário, portanto não oferece uma distribuição de
variabilidade pré-otimização.

O perfil confirma que a construção do modelo não era o gargalo: após as
mudanças, a construção inicial ficou entre 0,02 e 0,07 s, enquanto as
fases difíceis consumiram praticamente todo o orçamento dentro do CP-SAT.
O principal custo observado foi a prova por busca branch-and-bound de
J2 em 16/20 e 30/10 e de J4 em 20/10, com dezenas a centenas de milhares
de branches. O valor máximo observado dos objetivos escalados ficou na
ordem de dezenas de milhões, muito abaixo do limite seguro `2^62`; não
há evidência de overflow numérico. A resolução longa decorre
principalmente da dificuldade combinatória da otimização e de seus
bounds, não do tamanho dos inteiros ou da construção Python.

Nas fases J1–J4, a quantidade de variáveis/restrições foi reduzida:

| Cenário | Antes: variáveis/restrições | Depois: J1–J4 |
|---|---:|---:|
| 16 / 10 | 1.256 / 2.844 | 424 / 668 |
| 16 / 20 | 2.912 / 7.080 | 800 / 1.384 |
| 20 / 10 | 1.570 / 3.550 | 530 / 830 |
| 30 / 10 | 2.350 / 5.310 | 790 / 1.230 |

Isso é obtido sem mudar as designações possíveis: os `duty` e os
conectores binários de pares próximos são criados somente para P8; cada
par agora usa uma igualdade `min` que, em variáveis booleanas, equivale
ao AND anterior. A fase seguinte recebe a solução válida anterior como
hint, sem lock novo ou alteração de objetivo. Em 16/10 e 20/10, a fase P8
final ainda tem, respectivamente, 1.256/1.504 e 1.570/1.874
variáveis/restrições; as restrições de pares caíram porque o AND foi
representado por uma igualdade. Os registros por fase expõem esses
contadores, branches/conflicts, bounds e gaps.

O ganho de tamanho não certificou J2 em 16/20 ou 30/10 nem J4 em
20/10 no limite de 30 s. Uma busca experimental `HINT_SEARCH` foi
rejeitada: em 16/20, ela nem provou J1 no limite de 30 s (candidato
12.999.920 contra bound 2.000.000), pior que a busca automática padrão.
Por isso, presolve e estratégia padrão do OR-Tools foram mantidos; o
limite padrão permanece 30 s.

**Recomendação de orçamento:** 30 s mostrou margem confortável para
16/10. Para 20/10, usar ao menos 60 s neste ambiente, pois os ensaios
completaram em cerca de 37 s. Para períodos de 20 dias ou 30 militares,
120 s não garantiu todas as provas; qualquer implantação deve manter
esses casos como provisórios até receber `OPTIMAL`, sem assumir que um
limite maior certificará o resultado. O valor do timeout deve continuar
configurável por chamada e o backend futuro precisa preservar status,
última fase certificada e gaps.

## Integração institucional futura

A integração experimental atual já prepara JSON validado com IDs estáveis
e snapshots e invoca o worker local. Para qualquer evolução institucional,
um backend autorizado ainda precisará revisar identidade/permissões,
publicação, persistência auditável e recuperação. A confirmação deverá ser
uma operação separada. Esta biblioteca não lê cadastro, armazenamento
local nem dados de produção do Portal. Consulte
[`docs/ESTADO_ATUAL_E_CONTINUIDADE.md`](../docs/ESTADO_ATUAL_E_CONTINUIDADE.md)
para o estado atual do Portal.
