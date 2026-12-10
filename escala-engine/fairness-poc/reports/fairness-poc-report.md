# Relatório da prova de conceito de expectativas

> Relatório histórico de execuções da PoC L2. Os resultados e métricas
> abaixo pertencem aos cenários registrados, não ao estado operacional
> atual do Portal. Consulte [`docs/ESTADO_ATUAL_E_CONTINUIDADE.md`](../../../docs/ESTADO_ATUAL_E_CONTINUIDADE.md)
> para a situação vigente.

Os certificados de mistura listam escalas inteiras válidas e pesos. A certificação de otimalidade é numérica e baseada no gap de Frank-Wolfe da fase total e no gap Lagrangiano da fase por função; não equivale a uma prova simbólica exata.

| Cenário | E(Auxiliar) | E(Condutor) | E(total) | Misturas | Tempo (s) | Certificado total | Certificado funções |
|---|---:|---:|---:|---:|---:|---|---|
| scenario-1 | 10.000000000 | 10.000000000 | 20.000000000 | 211 | 13.783 | True | True |
| scenario-2 | 10.000000000 | 10.000000000 | 20.000000000 | 53 | 1.534 | True | True |
| scenario-3 | 10.000000000 | 10.000000000 | 20.000000000 | 208 | 12.497 | True | True |
| scenario-4 | 10.000000000 | 10.000000000 | 20.000000000 | 216 | 14.214 | True | True |
| scenario-5 | 10.000000000 | 10.000000000 | 20.000000000 | 115 | 4.665 | True | False |

## Expectativas por militar

### scenario-1 — 16 militares: 14 habilitados para ambas e 2 somente Auxiliar

| Militar | Auxiliar | Condutor | Total |
|---|---:|---:|---:|
| D01 | 0.535741872 | 0.714288656 | 1.250030529 |
| D02 | 0.535743567 | 0.714286965 | 1.250030532 |
| D03 | 0.535742866 | 0.714287662 | 1.250030529 |
| D04 | 0.535745876 | 0.714284653 | 1.250030529 |
| D05 | 0.535740879 | 0.714289649 | 1.250030528 |
| D06 | 0.535740859 | 0.714289668 | 1.250030526 |
| D07 | 0.535745946 | 0.714284582 | 1.250030528 |
| D08 | 0.535741587 | 0.714288943 | 1.250030530 |
| D09 | 0.535748054 | 0.714282476 | 1.250030530 |
| D10 | 0.535749105 | 0.714281422 | 1.250030528 |
| D11 | 0.535749748 | 0.714280779 | 1.250030527 |
| D12 | 0.535743442 | 0.714287090 | 1.250030532 |
| D13 | 0.535754541 | 0.714275989 | 1.250030530 |
| D14 | 0.535739065 | 0.714291463 | 1.250030528 |
| A01 | 1.249786297 | 0.000000000 | 1.249786297 |
| A02 | 1.249786297 | 0.000000000 | 1.249786297 |

### Comparação com os candidatos anteriores

| Grupo | Aux. candidato | Aux. PoC | Cond. candidato | Cond. PoC | Total candidato | Total PoC |
|---|---:|---:|---:|---:|---:|---:|
| dual (14) | 0.535714286 | 0.535744815 | 0.714285714 | 0.714285714 | 1.250000000 | 1.250030529 |
| auxiliary_only (2) | 1.250000000 | 1.249786297 | 0.000000000 | 0.000000000 | 1.250000000 | 1.249786297 |

Desvios quadráticos: total `1.04386549379e-08`, funções `0.0892246669668`. Gaps certificados informados pelo solver: total `8.82e-05`, funções `8.95e-05`.

### scenario-2 — 10 militares: 4 habilitados para ambas e 6 somente Auxiliar

| Militar | Auxiliar | Condutor | Total |
|---|---:|---:|---:|
| D01 | 0.000000000 | 2.500000014 | 2.500000014 |
| D02 | 0.000000000 | 2.500000034 | 2.500000034 |
| D03 | 0.000000000 | 2.499999919 | 2.499999919 |
| D04 | 0.000000000 | 2.500000033 | 2.500000033 |
| A01 | 1.666668040 | 0.000000000 | 1.666668040 |
| A02 | 1.666665971 | 0.000000000 | 1.666665971 |
| A03 | 1.666666291 | 0.000000000 | 1.666666291 |
| A04 | 1.666665863 | 0.000000000 | 1.666665863 |
| A05 | 1.666667848 | 0.000000000 | 1.666667848 |
| A06 | 1.666665987 | 0.000000000 | 1.666665987 |

### Comparação com os candidatos anteriores

| Grupo | Aux. candidato | Aux. PoC | Cond. candidato | Cond. PoC | Total candidato | Total PoC |
|---|---:|---:|---:|---:|---:|---:|
| dual (4) | 0.000000000 | 0.000000000 | 2.500000000 | 2.500000000 | 2.500000000 | 2.500000000 |
| auxiliary_only (6) | 1.666666667 | 1.666666667 | 0.000000000 | 0.000000000 | 1.666666667 | 1.666666667 |

Desvios quadráticos: total `0.16666666667`, funções `0.66666666667`. Gaps certificados informados pelo solver: total `7.24e-05`, funções `6.8e-06`.

### scenario-3 — Férias: um dos dois Auxiliar-only indisponível nos últimos 5 dias

| Militar | Auxiliar | Condutor | Total |
|---|---:|---:|---:|
| D01 | 0.577409944 | 0.714283476 | 1.291693420 |
| D02 | 0.577410630 | 0.714282788 | 1.291693418 |
| D03 | 0.577407748 | 0.714285677 | 1.291693424 |
| D04 | 0.577407644 | 0.714285777 | 1.291693421 |
| D05 | 0.577411194 | 0.714282229 | 1.291693423 |
| D06 | 0.577411536 | 0.714281883 | 1.291693420 |
| D07 | 0.577404177 | 0.714289247 | 1.291693424 |
| D08 | 0.577406532 | 0.714286889 | 1.291693421 |
| D09 | 0.577411568 | 0.714281855 | 1.291693422 |
| D10 | 0.577408740 | 0.714284684 | 1.291693424 |
| D11 | 0.577402947 | 0.714290479 | 1.291693425 |
| D12 | 0.577401293 | 0.714292130 | 1.291693423 |
| D13 | 0.577406488 | 0.714286932 | 1.291693421 |
| D14 | 0.577407465 | 0.714285954 | 1.291693420 |
| A01 | 1.291414237 | 0.000000000 | 1.291414237 |
| A02 | 0.624877856 | 0.000000000 | 0.624877856 |

### Comparação com os candidatos anteriores

| Grupo | Aux. candidato | Aux. PoC | Cond. candidato | Cond. PoC | Total candidato | Total PoC |
|---|---:|---:|---:|---:|---:|---:|
| dual (14) | 0.577380952 | 0.577407708 | 0.714285714 | 0.714285714 | 1.291666667 | 1.291693422 |
| auxiliary_full (1) | 1.291666667 | 1.291414237 | 0.000000000 | 0.000000000 | 1.291666667 | 1.291414237 |
| auxiliary_limited (1) | 0.625000000 | 0.624877856 | 0.000000000 | 0.000000000 | 0.625000000 | 0.624877856 |

Desvios quadráticos: total `1.04575075568e-08`, funções `0.0683988812798`. Gaps certificados informados pelo solver: total `8.84e-05`, funções `9.9e-05`.

### scenario-4 — Entrada: novo militar habilitado para ambas a partir do dia 6

| Militar | Auxiliar | Condutor | Total |
|---|---:|---:|---:|
| D01 | 0.522794601 | 0.690470317 | 1.213264919 |
| D02 | 0.522789251 | 0.690475662 | 1.213264913 |
| D03 | 0.522785567 | 0.690479345 | 1.213264912 |
| D04 | 0.522789795 | 0.690475119 | 1.213264914 |
| D05 | 0.522794675 | 0.690470242 | 1.213264917 |
| D06 | 0.522783746 | 0.690481170 | 1.213264916 |
| D07 | 0.522789746 | 0.690475170 | 1.213264916 |
| D08 | 0.522792794 | 0.690472122 | 1.213264916 |
| D09 | 0.522783750 | 0.690481163 | 1.213264913 |
| D10 | 0.522789714 | 0.690475203 | 1.213264917 |
| D11 | 0.522788140 | 0.690476779 | 1.213264919 |
| D12 | 0.522786607 | 0.690478307 | 1.213264914 |
| D13 | 0.522785419 | 0.690479496 | 1.213264915 |
| D14 | 0.522790124 | 0.690474793 | 1.213264917 |
| A01 | 1.213021019 | 0.000000000 | 1.213021019 |
| A02 | 1.213021017 | 0.000000000 | 1.213021017 |
| NEW01 | 0.254914035 | 0.333335112 | 0.588249147 |

### Comparação com os candidatos anteriores

| Grupo | Aux. candidato | Aux. PoC | Cond. candidato | Cond. PoC | Total candidato | Total PoC |
|---|---:|---:|---:|---:|---:|---:|
| dual (14) | 0.522759104 | 0.522788852 | 0.690476190 | 0.690476063 | 1.213235294 | 1.213264915 |
| auxiliary_only (2) | 1.213235294 | 1.213021018 | 0.000000000 | 0.000000000 | 1.213235294 | 1.213021018 |
| new (1) | 0.254901961 | 0.254914035 | 0.333333333 | 0.333335112 | 0.588235294 | 0.588249147 |

Desvios quadráticos: total `1.04632111391e-08`, funções `0.0837993112702`. Gaps certificados informados pelo solver: total `8.27e-05`, funções `9.9e-05`.

### scenario-5 — 16 militares: 4 habilitados para ambas e 12 somente Auxiliar

| Militar | Auxiliar | Condutor | Total |
|---|---:|---:|---:|
| D01 | 0.000000000 | 2.500000002 | 2.500000002 |
| D02 | 0.000000000 | 2.500000001 | 2.500000001 |
| D03 | 0.000000000 | 2.499999999 | 2.499999999 |
| D04 | 0.000000000 | 2.499999998 | 2.499999998 |
| A01 | 0.833333350 | 0.000000000 | 0.833333350 |
| A02 | 0.833333312 | 0.000000000 | 0.833333312 |
| A03 | 0.833333369 | 0.000000000 | 0.833333369 |
| A04 | 0.833333317 | 0.000000000 | 0.833333317 |
| A05 | 0.833333357 | 0.000000000 | 0.833333357 |
| A06 | 0.833333284 | 0.000000000 | 0.833333284 |
| A07 | 0.833333332 | 0.000000000 | 0.833333332 |
| A08 | 0.833333378 | 0.000000000 | 0.833333378 |
| A09 | 0.833333307 | 0.000000000 | 0.833333307 |
| A10 | 0.833333322 | 0.000000000 | 0.833333322 |
| A11 | 0.833333310 | 0.000000000 | 0.833333310 |
| A12 | 0.833333363 | 0.000000000 | 0.833333363 |

### Comparação com os candidatos anteriores

| Grupo | Aux. candidato | Aux. PoC | Cond. candidato | Cond. PoC | Total candidato | Total PoC |
|---|---:|---:|---:|---:|---:|---:|
| dual (4) | 0.000000000 | 0.000000000 | 2.500000000 | 2.500000000 | 2.500000000 | 2.500000000 |
| auxiliary_only (12) | 0.833333333 | 0.833333333 | 0.000000000 | 0.000000000 | 0.833333333 | 0.833333333 |

Desvios quadráticos: total `0.833333333333`, funções `0.208333333333`. Gaps certificados informados pelo solver: total `7.54e-05`, funções `1.16e-10`.

**Diagnóstico:** A geração de colunas da justiça por função parou por coluna repetida antes de atingir a tolerância.

## Verificação adicional do histórico ACTUAL

Histórico `D01` em 2026-09-29: bloqueio esperado em 2026-10-01, 2026-10-02. Atribuição indevida encontrada: `False`.

Os certificados completos, incluindo todas as escalas e pesos, estão no arquivo JSON junto deste relatório.
