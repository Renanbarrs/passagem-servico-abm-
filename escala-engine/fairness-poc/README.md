# Prova de conceito: marginais de escalas válidas

Este projeto é independente de `abm_schedule_engine`. Não importa nem
modifica o solver principal, suas funções objetivo ou seus testes.

## Método

1. Um solver inteiro (HiGHS por padrão, CP-SAT opcional) gera escalas
   inteiras com uma vaga por função/data, habilitações, indisponibilidades,
   entrada, conflito diário e quatro dias entre serviços, inclusive em
   relação ao histórico `ACTUAL`. Ambos só produzem uma coluna certificável
   quando retornam `OPTIMAL`; `FEASIBLE` nunca fecha o pricing.
2. Cada escala é uma coluna binária. O mestre escolhe pesos não negativos
   que somam 1 e minimiza primeiro os desvios quadráticos totais.
3. Uma segunda otimização minimiza os desvios por função, sujeita a
   manter o objetivo total dentro da tolerância reportada.
4. Geração de colunas resolve o pricing como MILP inteiro. HiGHS usa
   `mip_rel_gap=0`, exige bound finito quando retorna `OPTIMAL` e valida
   integralidade e escala; CP-SAT permanece disponível para comparação de
   reprodutibilidade. Um gap de Frank-Wolfe (e, no desempate, um gap
   Lagrangiano) limita quanto o valor global ainda pode melhorar; o bound
   HiGHS inclui margem de segurança numérica, enquanto o bound CP-SAT inclui
   a margem pelo arredondamento dos coeficientes inteiros.
5. Os pesos do certificado são convertidos em frações exatas. O
   verificador revalida a soma exata dos pesos, vagas, habilitações,
   disponibilidade, entrada, descanso, marginais, objetivos e a
   consistência do certificado de pricing.

O certificado é numérico/toleranciado, não uma prova simbólica exata.
Otimalidade só é marcada como certificada dentro da tolerância se o
mestre CLARABEL e o pricing selecionado terminarem com `OPTIMAL`, houver
viabilidade primal validada e o limite superior de gap ficar abaixo da
tolerância. Um resultado viável sem isso é reportado como não certificado.

## Componentes experimentais de reconstrução e conversão

Os módulos `fairness_poc.rational_weights` e
`fairness_poc.balanced_marginals` oferecem componentes isolados que ainda
não são chamados pela execução principal da PoC:

- `reconstruct_rational_weights` projeta explicitamente pesos numéricos
  para o simplex racional de denominador comum `10**12`, usando maiores
  restos e IDs estáveis para desempate. Informa a soma original, se houve
  projeção, pesos e marginais antes/depois e os erros observados. Limites
  de soma, erro por peso e erro por marginal são parâmetros; valores fora
  deles geram erro, sem normalização silenciosa.
- `convert_marginals_by_flow` recebe marginais `Fraction` exatas,
  convertidas previamente a partir de uma mistura verificada, e aplica
  fluxo de custo mínimo com `Q=10**6` por padrão. Conserva exatamente
  `Q` unidades por função/data, mantém cada célula e o total diário por
  militar entre floor/ceil e usa desempate lexicográfico estável sem
  custos infinitesimais. O desempate é feito por fixações sucessivas que
  preservam o custo ótimo inteiro; custos fracionários são escalados pelo
  mínimo múltiplo comum exato dos denominadores, sujeito ao limite seguro
  de 64 bits.
- A conversão calcula semanas e acumulados somando as células inteiras.
  Seu validador independente reexamina conservação, limites, identidade,
  agregados e cotas de erro. Os inteiros são também verificados contra
  um limite conservador para os valores deste período. Baselines históricos
  e limites completos de objetivos devem ser verificados novamente quando
  o componente for integrado ao CP-SAT.

Reconstruir pesos e converter marginais são operações distintas. A
reconstrução racional verifica uma mistura de escalas e recalcula
marginais; a conversão por fluxo balanceia essas marginais numa unidade
inteira comum. Estes módulos não alteram a fórmula, os resultados
anteriores, os relatórios existentes, nem consolidam expectativas como
baseline definitivo.

## Caminho experimental de quatro fases L2

`fairness_poc.four_phase.run_four_phase_column_generation` executa um
caminho experimental separado da CLI e da geração de colunas legada. Ele
minimiza, nesta ordem, justiça total acumulada, justiça por função
acumulada, justiça total diária e justiça por função diária. Cada fase
posterior mantém locks explícitos dos ótimos normalizados certificados
anteriormente.

O mestre usa CLARABEL e o pricing pode usar HiGHS ou CP-SAT. Uma fase só é
marcada como certificada numericamente quando mestre e pricing retornam
`OPTIMAL`, as verificações primais passam, o gap Lagrangiano fica dentro da
tolerância e o verificador independente reproduz objetivos, locks, bound e
viabilidade da coluna. Após as quatro fases, o caminho também pode reconstruir
os pesos racionais e converter as marginais diárias pelo fluxo balanceado.
Falha em qualquer etapa deixa o resultado `PROVISIONAL`; a conversão não
atualiza baseline. A PoC não importa nem chama o motor principal; um
adaptador externo e experimental demonstra o mapeamento em
[`../integration/README.md`](../integration/README.md).

A configuração e o certificado registram os solvers/versões, a entrada
canônica e seu hash, colunas, objetivos, locks, bounds, gaps, erros de
reconstrução e conversão e as validações independentes. A ordem das
coordenadas é validada por data, função e identificador, e as colunas são
mantidas em ordem determinística pelo identificador estável. Isso melhora a
reprodutibilidade dentro da mesma combinação de versões e parâmetros; não é
uma prova de igualdade entre versões de solver nem uma prova racional exata
de otimalidade.

O resultado também expõe `timings_seconds` para geração de colunas,
reconstrução racional, conversão inteira e duração total da chamada.
`wall_time_seconds` corresponde à duração total, inclusive reconstrução e
conversão quando executadas. Esses campos são somente observabilidade e não
alteram critérios de certificação.

Exemplo de uso programático:

```python
from fairness_poc.four_phase import (
    FourPhaseConfig,
    run_four_phase_column_generation,
)

result = run_four_phase_column_generation(
    problem,
    FourPhaseConfig(pricing_solver="HIGHS", pricing_workers=1),
)
```

O caminho é experimental e não substitui nem altera a CLI de duas fases.
Os testes pequenos em `tests/test_four_phase.py` cobrem as quatro fórmulas,
gradientes, locks, certificação de ponta a ponta, reconstrução/conversão e
reprodutibilidade para a mesma entrada e ambiente.

Medição de referência anterior à estabilização (pricing HiGHS, gap `5e-5`,
limite global de 15 s por caso, sem executar conversão após as fases), no
ambiente Python 3.14.10 / OR-Tools 9.15.6755 / CVXPY 1.9.3 / CLARABEL 0.11.1 /
SciPy 1.18.1:

| Militares | Dias | Fases certificadas | Colunas | Tempo medido | Resultado |
|---:|---:|---:|---:|---:|---|
| 16 | 10 | 4/4 | 93 | 4,226 s | Certificado numericamente |
| 16 | 20 | 4/4 | 109 | 13,028 s | Certificado numericamente |
| 20 | 10 | 4/4 | 104 | 4,876 s | Certificado numericamente |
| 20 | 20 | 3/4 | 103 | 15,071 s | Provisório: limite de tempo |
| 30 | 10 | 4/4 | 122 | 8,059 s | Certificado numericamente |
| 30 | 20 | 3/4 | 67 | 15,104 s | Provisório; registro original apontou coluna repetida |

## Diagnóstico e rebenchmark da Etapa 3

As alterações desta etapa mantêm a sequência lexicográfica e os limites
originais: HiGHS, gap `5e-5`, limite global de 15 s por caso, limite de 5 s
por chamada de pricing, até 100 iterações por fase e um worker. Não foi
ampliada nenhuma tolerância nem usado limite maior na comparação principal.

| Militares | Dias | Antes: fases/colunas/tempo | Depois: fases/colunas/tempo | Tempos das fases depois (s) | Fase 4: iterações; gap; resultado |
|---:|---:|---:|---:|---|---|
| 16 | 10 | 4/4; 93; 4,226 s | 4/4; 93; 4,458 s | 0,196 / 0,567 / 1,069 / 2,558 | 46; `4,851e-5`; certificada |
| 16 | 20 | 4/4; 109; 13,028 s | 4/4; 109; 12,690 s | 5,064 / 1,524 / 1,710 / 4,332 | 56; `4,761e-5`; certificada |
| 20 | 10 | 4/4; 104; 4,876 s | 4/4; 104; 5,413 s | 0,247 / 0,531 / 1,532 / 3,066 | 52; `4,629e-5`; certificada |
| 20 | 20 | 3/4; 103; 15,071 s | 3/4; 104; 15,240 s | 7,071 / 1,843 / 2,225 / 4,039 | 48; `1,399e-4`; limite global; gap acima da tolerância |
| 30 | 10 | 4/4; 122; 8,059 s | 4/4; 122; 8,222 s | 0,562 / 1,039 / 2,274 / 4,292 | 58; `4,700e-5`; certificada |
| 30 | 20 | 3/4; 67; 15,104 s | 3/4; 97; 15,382 s | 6,187 / 1,959 / 3,373 / 3,774 | 30; `5,368e-4`; limite global; gap acima da tolerância |

Os tempos são medições exploratórias de uma execução por cenário nesta
máquina, não garantias de desempenho. Não há evidência de ganho global de
desempenho: pequenas diferenças entre as rodadas são compatíveis com
variabilidade de execução. O cache da estrutura esparsa reduz trabalho de
preparação repetido, mas esse custo é pequeno nas medições; o pricing domina
os casos longos. Por exemplo, no replay 20/20 o pricing consumiu cerca de
11,4 s, contra 2,8 s no mestre; em 30/20, cerca de 11,3 s no pricing, contra
2,7 s no mestre.

O apontamento anterior de coluna repetida com gap acima do limite no cenário
30/20 não foi reproduzido nos replays de referência nem nesta rodada: os dois
cenários longos pararam por limite global durante a quarta fase, com gaps
acima de `5e-5`. Portanto, o registro antigo não permite atribuir sua causa
raiz a degenerescência, tolerância ou erro de bound. A coluna repetida não é
critério de convergência: cada registro agora inclui identificador e índice
da coluna, status do pricing, custo reduzido, gap, bound, multiplicadores
efetivos dos locks e falhas dos gates; uma repetição com gap não certificado
continua provisória.

O certificado também é reavaliado por cálculos independentes dos gradientes,
objetivos, viabilidade das colunas, locks, bound global e decomposição do gap.
Foram adicionadas verificações conservadoras do bound do pricing para os
locks anteriores e para a margem de quantização do CP-SAT. Esses controles
reforçam o certificado numérico, mas não convertem HiGHS/CVXPY em uma prova
racional exata.

### Rodada exploratória separada: limite de 60 s

Somente para avaliar os dois casos longos, uma segunda rodada elevou o limite
global a 60 s, mantendo gap `5e-5`, limite de 5 s por chamada de pricing,
100 iterações e um worker. Ambos certificaram as quatro fases:

| Militares | Dias | Resultado | Tempo | Iterações por fase | Colunas finais | Gap da fase 4 |
|---:|---:|---|---:|---|---:|---:|
| 20 | 20 | 4/4 numericamente certificadas | 16,536 s | 6 / 16 / 36 / 62 | 117 | `4,767e-5` |
| 30 | 20 | 4/4 numericamente certificadas | 19,383 s | 7 / 20 / 42 / 65 | 131 | `4,799e-5` |

Essa rodada é exploratória e não substitui nem se mistura à comparação de
15 s. Mostra que os dois casos podem terminar com mais tempo nesta máquina,
mas não transforma os resultados provisórios da configuração original em
certificados.

### Verificações da Etapa 3

A suíte da PoC passou com **63 testes** no ambiente Python 3.14. Os testes
incluem repetição de coluna com gap positivo e sem gap material,
degenerescência, limites de tempo, bounds inválidos, tolerâncias próximas ao
limite, gradientes e locks, validação independente e reprodutibilidade em
processos separados. Resultados `NUMERICALLY_CERTIFIED` significam que os
gates e as verificações passaram dentro das tolerâncias configuradas; não
representam prova formal exata.

## Instalação no Windows PowerShell

Use um interpretador Python suportado pelo OR-Tools, de 3.10 a 3.14:

```powershell
Set-Location 'C:\caminho\para\ABM\escala-engine\fairness-poc'
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e .
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m fairness_poc --pricing-solver HIGHS --output-dir .\reports
```

O projeto principal já pode ter seu próprio ambiente virtual. O ambiente
acima é separado e não altera as dependências dele.

Para ajustar tempo e tolerância:

```powershell
.\.venv\Scripts\python.exe -m fairness_poc --time-limit 120 --gap-tolerance 0.000001 --max-iterations 300
```

Quando CP-SAT é selecionado, usa um worker e semente fixa por padrão. Para
registrar explicitamente a configuração e logs detalhados do mestre:

```powershell
.\.venv\Scripts\python.exe -m fairness_poc `
  --time-limit 120 `
  --gap-tolerance 0.0001 `
  --max-iterations 300 `
  --pricing-workers 1 `
  --seed 20261104 `
  --pricing-solver HIGHS `
  --verbose-master `
  --output-dir .\reports
```

O mestre primário aceita `CLARABEL`, `OSQP` ou `SCS`; a fase secundária
aceita `CLARABEL` ou `SCS`, pois a restrição de preservação da justiça total
é cônica. A combinação `--primary-master-solver OSQP
--secondary-master-solver CLARABEL` permite comparar o QP primário com
CLARABEL sem trocar a formulação nem reduzir os critérios de certificação.
`optimal_inaccurate`, pricing `FEASIBLE`, inviabilidade primal ou gap acima
da tolerância nunca certificam otimalidade. Uma escala/mistura viável sem
esses certificados deve ser tratada apenas como provisória.

Para verificar as escalas e pesos salvos no certificado:

```powershell
.\.venv\Scripts\python.exe -m fairness_poc --verify .\reports\fairness-poc-results.json
```

Para repetir os benchmarks de desempenho e os casos adicionais de justiça:

```powershell
.\.venv\Scripts\python.exe -m fairness_poc.evaluation `
  --benchmark-time-limit 30 `
  --fairness-time-limit 15 `
  --sensitivity-time-limit 120 `
  --gap-tolerance 0.0001 `
  --max-iterations 120 `
  --output-dir .\reports\evaluation
```

`--pricing-solver CP-SAT` seleciona o pricing CP-SAT; `HIGHS` usa o MILP
inteiro do SciPy/HiGHS. A validação de reprodutibilidade sempre usa CP-SAT,
com duas execuções independentes por configuração de um e oito workers,
semente fixa e `PYTHONHASHSEED` fixado. O relatório registra os PIDs,
certificações, gaps, colunas e diferenças entre expectativas.

`--sensitivity-time-limit` controla separadamente os testes ampliados dos
cenários 1, 3 e 4 (o padrão é 120 segundos). Os tempos configurados e
efetivamente usados ficam registrados no relatório.

O benchmark usa equipes de 16, 20 e 30 militares, mantendo dois
Auxiliares-only e aumentando o grupo habilitado para ambas as funções.
Os casos extras cobrem férias no início/meio/fim, entrada, disponibilidade
muito reduzida, histórico ACTUAL e impossibilidade de igualdade total.
Três cenários também são repetidos com 120 segundos e até 300 iterações
para medir se o aumento do limite ajuda. As execuções produzem um JSON e
um relatório Markdown; tempos são específicos do computador e da
configuração registrada no relatório.

## Cenários

Os cinco cenários usam dez dias, de 2026-10-01 a 2026-10-10. Cada um
inclui um serviço `ACTUAL` fictício em 2026-09-27; ele respeita o descanso
de quatro dias e não bloqueia o primeiro dia. Um teste adicional usa
`D01` em 2026-09-29 para comprovar o bloqueio de 01 e 02 de outubro.

Antes de gerar colunas, a PoC calcula uma cota superior necessária para
cada função: a capacidade máxima individual respeita habilitação,
disponibilidade, entrada, histórico e descanso de quatro dias. Com apenas
dois Condutores em dez dias, cada um pode cobrir no máximo três datas; a
capacidade 6 é inferior às dez vagas, então o caso é rejeitado antes do
pricing. Passar por essa cota não garante viabilidade: os conflitos entre
funções ainda exigem o solver inteiro.

As expectativas candidatas anteriores são comparadas com os resultados
do mestre. Diferenças podem surgir porque agora o alvo é otimizado sobre
a distribuição convexa de escalas com descanso, em vez de simplesmente
distribuir oportunidades por dia.

## Limitações

- CP-SAT é chamado repetidamente pelo pricing; o custo cresce com dias,
  militares, indisponibilidades e iterações de geração de colunas.
- O mestre convexo usa tolerâncias numéricas. O gap certificado é um
  limite dentro dessas tolerâncias, não aritmética exata.
- O descanso histórico neste PoC usa serviços `ACTUAL` anteriores ao
  período. Entradas de histórico no mesmo dia por pessoa devem ser
  consolidadas pelo chamador.
- Os exemplos e nomes são fictícios. Este código não lê banco, API nem
  dados do Portal.
- Não há rodízio por função nem preferência de oito dias na construção
  da distribuição.
