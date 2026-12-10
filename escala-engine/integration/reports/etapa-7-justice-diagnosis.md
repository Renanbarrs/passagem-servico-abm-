# Etapa 7 - Diagnostico da justica e de J2

> Diagnóstico histórico da Etapa 7, baseado no fixture e hash indicados
> abaixo. Não descreve o estado atual do Portal nem é um novo benchmark.
> Consulte [`docs/ESTADO_ATUAL_E_CONTINUIDADE.md`](../../../docs/ESTADO_ATUAL_E_CONTINUIDADE.md)
> para a situação vigente.

- Fixture: [`../fixtures/etapa-7-request-v2.json`](../fixtures/etapa-7-request-v2.json)
- SHA-256: `38c0b3ac67c4576023a42e5af1f7f029874c7fb2cfdedec9e19d9fc980956af3`
- Entrada: 16 militares, 14 habilitados as duas funcoes, 2 somente Auxiliar; periodo 2026-10-01 a 2026-10-10; Q=1,000,000.

Todos os dados sao ficticios. A entrada congelada passou no schema JSON v2. K vem exclusivamente de `credit`; descanso usa `actual`; B e a expectativa historica; E e a expectativa nova. Nenhuma baseline foi atualizada.

## Resultado e leitura da distribuicao

A PoC L2 estava `FULLY_CERTIFIED_NUMERICALLY`. O motor certificou J1 = 2.000000 (objetivo inteiro 2.000.000). J2 teve candidato 12.328866, mas nao esta certificado. A escala principal observada atribuiu 3 servicos a A01 e D01 e 1 aos outros 14 militares.

A concentracao e coerente com a justica acumulada, nao uma regra de uniformidade: A01 tem K=1, B=2 e E=2,069909; X=3 deixa desvio total 0,069909. D01 tem K(total)=1, B(total)=2 e E(total)=2,130454; X=3 deixa desvio 0,130454. Para ambos, X=2 elevaria o desvio total em aproximadamente uma unidade. J1 provou que o valor global 2,0 e otimo; isso nao certifica J2 nem torna obrigatoria essa escala especifica.

A tabela usa `A/D/T = Auxiliar/Condutor/Total`. `Delta abs A/D/T` e o desvio absoluto acumulado (`K+X` versus `B+E`). `J1_i` e a parcela total individual; `J2_i` e a soma das parcelas por funcao. E e desvios sao exibidos com seis casas; os valores exatos ficam no JSON ao lado.

| Militar | K A/D/T | B A/D/T | E A/D/T | X A/D/T | Delta abs A/D/T | J1_i | J2_i | Elegiveis A/D | Bloqueio por actual |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| A01 | 1/0/1 | 2.000000/0.000000/2.000000 | 2.069909/0.000000/2.069909 | 3/0/3 | 0.069909/0.000000/0.069909 | 0.069909 | 0.069909 | 10/0 | nenhuma |
| A02 | 1/0/1 | 1.000000/0.000000/1.000000 | 1.083251/0.000000/1.083251 | 1/0/1 | 0.083251/0.000000/0.083251 | 0.083251 | 0.083251 | 10/0 | nenhuma |
| D01 | 0/1/1 | 1.000000/1.000000/2.000000 | 1.393957/0.736497/2.130454 | 2/1/3 | 0.393957/0.263503/0.130454 | 0.130454 | 0.657460 | 10/10 | nenhuma |
| D02 | 1/0/1 | 1.000000/0.000000/1.000000 | 0.363092/0.645631/1.008723 | 1/0/1 | 0.636908/0.645631/0.008723 | 0.008723 | 1.282539 | 9/9 | 2026-10-01 |
| D03 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424170/0.718138/1.142308 | 1/0/1 | 0.575830/0.718138/0.142308 | 0.142308 | 1.293968 | 10/10 | nenhuma |
| D04 | 0/1/1 | 0.000000/1.000000/1.000000 | 0.424168/0.718136/1.142304 | 1/0/1 | 0.575832/0.718136/0.142304 | 0.142304 | 1.293968 | 10/10 | nenhuma |
| D05 | 0/1/1 | 0.000000/1.000000/1.000000 | 0.424137/0.718169/1.142306 | 0/1/1 | 0.424137/0.281831/0.142306 | 0.142306 | 0.705968 | 10/10 | nenhuma |
| D06 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424149/0.718161/1.142310 | 0/1/1 | 0.424149/0.281839/0.142310 | 0.142310 | 0.705988 | 10/10 | nenhuma |
| D07 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424145/0.718166/1.142311 | 0/1/1 | 0.424145/0.281834/0.142311 | 0.142311 | 0.705979 | 10/10 | nenhuma |
| D08 | 1/0/1 | 1.000000/0.000000/1.000000 | 0.424153/0.718151/1.142304 | 0/1/1 | 0.424153/0.281849/0.142304 | 0.142304 | 0.706002 | 10/10 | nenhuma |
| D09 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424158/0.718143/1.142301 | 0/1/1 | 0.424158/0.281857/0.142301 | 0.142301 | 0.706015 | 10/10 | nenhuma |
| D10 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424173/0.718131/1.142304 | 1/0/1 | 0.575827/0.718131/0.142304 | 0.142304 | 1.293958 | 10/10 | nenhuma |
| D11 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424145/0.718157/1.142302 | 0/1/1 | 0.424145/0.281843/0.142302 | 0.142302 | 0.705988 | 10/10 | nenhuma |
| D12 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424094/0.718212/1.142306 | 0/1/1 | 0.424094/0.281788/0.142306 | 0.142306 | 0.705882 | 10/10 | nenhuma |
| D13 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424153/0.718150/1.142303 | 0/1/1 | 0.424153/0.281850/0.142303 | 0.142303 | 0.706003 | 10/10 | nenhuma |
| D14 | 0/0/0 | 0.000000/0.000000/0.000000 | 0.424146/0.718158/1.142304 | 0/1/1 | 0.424146/0.281842/0.142304 | 0.142304 | 0.705988 | 10/10 | nenhuma |

## J2: benchmarks antes/depois

J2 consumiu quase todo o orcamento global. J1 resolveu em aproximadamente 0,08-0,15 s; construcao inicial ficou abaixo de 0,04 s. O candidato de J2 permaneceu 12,328866. O bound e inferior para minimizacao; gap positivo significa que a otimalidade continua sem prova.

| Orcamento | Execucao | J1 | J2 | Candidato | Bound | Gap abs./rel. | Branches / conflicts em J2 | Vars / restricoes em J2 | Restante antes de J2 |
|---:|---|---|---|---:|---:|---:|---:|---:|---:|
| 30.0 s | Antes | OPTIMAL (2.000000) | FEASIBLE | 12.328866 | 12.053868 | 0.274998 / 2.230521% | 162,657 / 6,694 | 444 / 690 | 29.83 s |
| 30.0 s | Depois | OPTIMAL (2.000000) | FEASIBLE | 12.328866 | 12.055080 | 0.273786 / 2.220691% | 154,510 / 7,054 | 444 / 690 | 29.90 s |
| 60.0 s | Antes | OPTIMAL (2.000000) | FEASIBLE | 12.328866 | 12.053868 | 0.274998 / 2.230521% | 251,357 / 14,912 | 444 / 690 | 59.90 s |
| 60.0 s | Depois | OPTIMAL (2.000000) | FEASIBLE | 12.328866 | 12.058214 | 0.270652 / 2.195271% | 249,332 / 15,157 | 444 / 690 | 59.90 s |
| 120.0 s | Antes | OPTIMAL (2.000000) | FEASIBLE | 12.328866 | 12.053868 | 0.274998 / 2.230521% | 415,757 / 33,196 | 444 / 690 | 119.90 s |
| 120.0 s | Depois | OPTIMAL (2.000000) | FEASIBLE | 12.328866 | 12.059044 | 0.269822 / 2.188539% | 446,674 / 29,045 | 444 / 690 | 119.90 s |

O limite superior nas 48 variaveis acumuladas caiu de 494,000,000 para 152,270,272 (-69.18%). O maior limite caiu de 11,000,000 para 4,130,454. O GCD comum entre escala e alvos inteiros foi 1, entao nao houve reducao inteira exata por divisor comum. O modelo J2 permaneceu com 444 variaveis, 690 restricoes e 32 termos no objetivo. Nao houve ganho de tempo demonstrado nem certificacao J2.

## Experimentos controlados

| Experimento | O que muda | Resultado | Interpretacao |
|---|---|---|---|
| B_uniform_expectations | E e Q (expectativas uniformes) | J2 OPTIMAL em 0.143s; J1=6.087546; J2=13.671062 | Problema diferente; nao substitui E da PoC. |
| C_zero_all_history_actual_also_removed | K, B e actual zerados | J1 FEASIBLE; J2 NOT_RUN | O contrato acopla credit e actual; a remocao tambem altera descanso. |
| D_epigraph_abs_same_optimum | AddAbsEquality -> epigrafo linear | J2 FEASIBLE; candidato 12.328954, bound 8.192797, gap 33.548320% | Pior bound/gap; formulacao rejeitada. |
| D_no_hints | Hints entre fases removidos | J2 FEASIBLE; candidato 12.328866, bound 12.057272 | Mesmo candidato no limite de 15 s; hints mantidos. |
| D_no_J1_lock_nonlex_control | Lock J1 omitido (nao lexicografico) | J1=3.715398; candidato J2=12.206734 | J2 menor, mas J1 piora de 2,0; lock necessario. |

A busca com J1 fixado em 2 e cutoff estrito J2 <= 12,328,865, sem hint incompativel, terminou `UNKNOWN` apos 120 s. Nao encontrou escala com J2 menor, mas tambem nao provou que ela nao exista. Veja [`etapa-7-j2-improvement-search.json`](./etapa-7-j2-improvement-search.json).

## Descanso, simetria, variacao e seguranca

O unico bloqueio historico dentro do periodo para este fixture e D02 em 2026-10-01, por `actual` em 2026-09-28 (diferenca de tres dias; o minimo e quatro). Os demais `actual` nao bloqueiam datas do periodo. Os perfis nao sao exatamente intercambiaveis em habilitacoes, K/B, marginais, disponibilidade e historico; nenhuma quebra de simetria foi aplicada.

A variacao com ferias de A02 (03-05/10), retorno em 06/10 e ingresso de D15 em 06/10 manteve J1 OPTIMAL, J2 FEASIBLE e J3/J4/P8 NOT_RUN. O candidato J2 permaneceu 13,282470; o bound foi de 13,010916 para 13,071796; a escala passou validacao operacional independente. O JSON integral da execucao e gerado localmente; o resumo versionado esta em `etapa-7-variation-after.json`.

Nas execucoes normais, J1 so e fixada apos OPTIMAL. A escala principal respeita J1=2 e as restricoes duras, mas continua provisoria porque J2 nao foi certificado; as fases seguintes nao foram executadas. Nenhum baseline foi persistido.

## Validacao

Fixture/hash/schema: `integration/tests/test_adapter.py::test_frozen_stage6_request_is_schema_valid_and_hash_pinned`. Otimizacao: regressoes em `tests/test_lexicographic.py`. A suite completa passou: 121 testes, com um aviso numerico CVXPY na PoC.
