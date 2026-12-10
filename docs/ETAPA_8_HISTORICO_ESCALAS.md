# Etapa 8 — Escalas provisórias e arquitetura do histórico

> Registro histórico da Etapa 8: descreve o estado e as decisões daquela
> etapa, não o estado atual do Portal. Para a situação consolidada e os
> próximos passos, consulte [`ESTADO_ATUAL_E_CONTINUIDADE.md`](./ESTADO_ATUAL_E_CONTINUIDADE.md).

## Escopo e proteção

Esta etapa não altera as fórmulas de justiça, a ordem J1 → J2 → J3 → J4
→ P8, as tolerâncias nem os dados da PoC. O modo certificado permanece o
padrão. O Portal não foi conectado ao motor e nenhuma migração foi
aplicada.

O fixture congelado da Etapa 7 foi reutilizado sem executar a PoC:

- SHA-256: `38c0b3ac67c4576023a42e5af1f7f029874c7fb2cfdedec9e19d9fc980956af3`
- 16 militares; 14 habilitados para as duas funções e 2 somente para
  Auxiliar; 10 dias; Q = 1.000.000.
- Entrada: [`../escala-engine/integration/fixtures/etapa-7-request-v2.json`](../escala-engine/integration/fixtures/etapa-7-request-v2.json)

## Modo operacional provisório

### Garantias e limites

O motor agora oferece dois modos:

1. `certified` (padrão): mantém o comportamento estrito; para na primeira
   fase sem `OPTIMAL`.
2. `operational_provisional`: depois de parar a sequência certificada,
   usa um orçamento adicional próprio para tentar as fases seguintes.

A continuação:

- conserva por igualdade cada objetivo já certificado;
- limita cada objetivo não certificado ao melhor valor da escala válida
  disponível, sem permitir que fases posteriores o piorem;
- distribui o orçamento adicional entre as fases ainda disponíveis, para
  dar oportunidade a J3, J4 e P8;
- mantém a última escala válida se a busca não encontrar uma candidata,
  retornar `UNKNOWN` ou falhar na validação;
- valida novamente cobertura de vagas, elegibilidade, dupla designação e
  descanso histórico e entre serviços;
- deixa `status = FEASIBLE`, conserva `last_certified_phase` como o
  prefixo de fases estritamente ótimas e relata as tentativas em campos
  separados `heuristic_phase_statuses` e `heuristic_phase_results`.

Uma busca heurística que termine com status CP-SAT `OPTIMAL` descreve
somente a subbusca limitada pelo incumbent; recebe status
`HEURISTIC_OPTIMAL` e nunca um certificado lexicográfico. A saída guarda
`certified_optimum: null` para essas fases. `final_schedule_objective`
permite conferir cada métrica da escala final, mesmo quando uma fase
posterior encontra uma escala que melhora um valor provisório anterior.

### Comparação no fixture congelado

Uma execução por modo, com seed, worker, entrada e orçamento certificado
iguais. O modo operacional recebeu mais 10 segundos; essa diferença é
orçamento adicional e não deve ser interpretada como aceleração.

| Métrica | Certificado | Operacional provisório |
|---|---:|---:|
| Orçamento principal | 30 s | 30 s |
| Orçamento adicional | — | até 10 s, repartido entre as fases |
| Tempo total medido | 30,035 s | 39,700 s |
| Status global | `FEASIBLE` | `FEASIBLE` |
| Prefixo certificado | J1 | J1 |
| J1 | 2,000000 | 2,000000 |
| J2 candidato | 12,328866 | 12,328866 |
| J3 na escala final | 15,253124 | 15,252598 |
| J4 na escala final | 23,916644 | 23,912776 |
| P8 | 16 | 15 |
| Status adicional | não executado | J3 `HEURISTIC_FEASIBLE`; J4 `HEURISTIC_FEASIBLE`; P8 `HEURISTIC_OPTIMAL` |
| Validação operacional independente | válida | válida |

O valor de J3 caiu 0,000526 e o de J4 caiu 0,003868; P8 caiu de 16
para 15. A contagem por militar permaneceu: A01 e D01 com três serviços
cada, os outros 14 com um. O total semanal continuou 8/12. O menor
intervalo adjacente, incluindo o histórico `actual`, foi de quatro dias
nos dois resultados. Nenhuma ocorrência de descanso ou outra restrição
dura foi detectada. Assim, houve melhora mensurável nas métricas
objetivas, não uma mudança visual da distribuição nem prova de ótimo.

O resultado operacional continua provisório: J2 não foi certificado; J3
e J4 terminaram `FEASIBLE` na subbusca; o status ótimo de P8 é somente
condicional. Os valores finais foram recalculados a partir da escala,
não inferidos do status do solver.

Relatórios reproduzíveis:

- [Resultado do modo certificado](../escala-engine/integration/reports/etapa-8-certified.json)
- [Resultado do modo operacional](../escala-engine/integration/reports/etapa-8-operational.json)

## Auditoria do Portal ABM

| Área | O que foi verificado no código | Persistência real |
|---|---|---|
| Início e navegação | App Router em `passagem-servico-abm/src/app/` e shell compartilhado | Nenhuma |
| Passagem de Serviço | `/nova-passagem`, etapas e conferência em estado React no `PassageWizard` | Não salva; a própria rota informa rascunho temporário |
| QIS | `/qis`, editor e repositório `LocalStorageQisRepository` | `localStorage` do navegador |
| Escalas do Portal | `/escalas`, designações manuais e `LocalStorageDutyRosterRepository` | `localStorage`; não chama o motor |
| Avisos e Determinações | `/avisos`, mural e `LocalStorageAnnouncementRepository` | `localStorage`; anexos não são enviados |
| Motor Python | Pacote separado em `escala-engine/`, schemas JSON v2, CLI e adaptador experimental local | Arquivos locais; sem API e sem conexão com Portal/banco |
| APIs do Next.js | Nenhuma rota `route.ts` encontrada em `src/app/` | Não aplicável |
| Banco/migrações | Uma migração `0001_service_passages.sql`, para estruturas iniciais da Passagem | Não aplicada; sem conexão, credenciais ou provedor configurados |

A migração existente cobre passagens, viaturas por passagem,
abastecimentos, categorias/ocorrências e providências por setor, com
restrições e triggers de consistência. Não constitui um esquema de
histórico de escalas, cadastro mestre de militares, execução de serviços,
créditos, expectativas, versões de escala ou certificações. Não há
serviço de dados compartilhado entre os módulos.

Os protótipos, o README e a especificação descrevem o escopo demonstrativo;
isso não equivale a autenticação, autorização de servidor, dados oficiais
ou persistência multiusuário. A migração PostgreSQL é preparação local,
não prova de que exista um banco conectado.

## Proposta de modelo persistente

O motor continua sendo um componente de cálculo puro: recebe uma
solicitação v2 reproduzível e devolve uma resposta. Um serviço de backend
futuro carregaria snapshots do banco, chamaria o motor e registraria a
resposta; o navegador não chamaria diretamente o solver nem teria
credenciais administrativas.

### Entidades e relações

```text
personnel ──< personnel_eligibility_history
    │       ├─< personnel_unavailabilities
    │       └─< roster_entries (militar escalado)
    │
roster_periods ──< roster_versions ──< generation_runs
       │                  │                  ├─ request_snapshot + hashes
       │                  │                  ├─ phase_results/certificates
       │                  │                  └─ roster_entries
       │                  └─ approval/publication events
       └─ active_version_id

roster_entries ──0..1── execution_records
       │                   └─ pessoa que executou, data/função e evidência
       ├─< fairness_credit_ledger
       └─< fairness_expectation_ledger

all mutable aggregates ──< audit_events
```

| Entidade proposta | Conteúdo e invariantes |
|---|---|
| `personnel` | ID estável, snapshot de nome/posto e estado. Não reutilizar IDs nem reescrever nomes históricos quando o cadastro mudar. |
| `personnel_eligibility_history` | Habilitações de Auxiliar/Condutor com início/fim de validade e autor da mudança. O solver recebe o snapshot efetivo para o período; edição atual não altera escala antiga. |
| `personnel_unavailabilities` | Férias e demais intervalos inclusivos, pessoa, tipo, período, estado e proveniência. Correções preservam auditoria. |
| `roster_periods` | Período pretendido, estado de ciclo de vida, versão ativa e metadados de concorrência. A política para períodos sobrepostos ainda requer aprovação. |
| `roster_versions` | Snapshot imutável de cada escala candidata, origem (geração/revisão), versão anterior, horários, autor e motivo de revisão. |
| `generation_runs` | Cada tentativa: entrada v2 exata, hash, snapshots de efetivo/habilitações/indisponibilidades, Q, versão do contrato/fórmulas, versão do solver, seed/workers, orçamento, tempos, status, bounds, objetivos e fases certificadas/provisórias. |
| `roster_entries` | Uma linha por versão/data/função, pessoa originalmente escalada e snapshot de nome; restrição única por `(roster_version_id, date, role)`. |
| `execution_records` | Quem realmente executou e quando; relaciona-se ao posto/entrada planejada, sem apagar a pessoa originalmente escalada. A retificação fica em evento separado. |
| `fairness_credit_ledger` | Eventos de crédito K com origem identificável, pessoa, função, período/entrada e ação de reversão compensatória. Chave de idempotência impede contagem duplicada. |
| `fairness_expectation_ledger` | Fração exata por pessoa/função/período, numerador/denominador, Q/marginais de origem e versão da política. Valores B não são inferidos de K. |
| `roster_approval_events` | Autor, data, decisão, versão exata aprovada e observações; aprovação não modifica o snapshot da geração. |
| `audit_events` | Ator, instante, entidade/versão/campo, valor anterior e novo, justificativa e correlation ID. Somente append; sem credenciais ou dados pessoais desnecessários. |

As marginais diárias devem ser guardadas na tentativa ou no seu snapshot
de entrada, junto com a escala Q. Não arredondar expectativas históricas:
frações ficam exatas. Guardar também os dados necessários à explicação
por militar: elegibilidade, indisponibilidades, K, B, E, restrições de
descanso aplicáveis e contribuições dos objetivos. O relatório explica
por que uma alocação foi possível/avaliada, mas não deve afirmar que ela
era a única se havia soluções equivalentes.

### Rastreabilidade e consistência

- Uma tentativa referencia imutavelmente uma versão de entrada e um
  hash. Alterar o cadastro depois não reescreve a justificativa daquela
  escala.
- Publicar ou retificar cria versão nova; versões anteriores e seus
  resultados não são sobrescritos.
- Atualizações de estado, ponteiro de versão ativa, auditoria e eventos
  de histórico são transacionais.
- Índices/constraints devem impedir duas pessoas na mesma vaga e uma
  pessoa em duas funções na mesma data, além de chaves de idempotência
  para efetivações e reversões.
- Quando uma decisão administrativa for corrigida, registrar evento
  compensatório ou nova versão; não apagar eventos já usados em
  cálculos.
- O motor recebe `credit` para K e `actual` para descanso. O banco deve
  preservar as duas pessoas e a proveniência sem inferir que são iguais.

## Ciclo de vida proposto

Não misturar estado administrativo com qualidade matemática. Recomenda-se
manter dois campos independentes:

**Ciclo administrativo:** `draft` → `generated` → `awaiting_approval` →
`published` → `in_execution` → `closed`; revisões posteriores criam uma
versão `amended` ou `replaced`, mantendo a versão anterior. Um período
cancelado pode ter estado terminal próprio, a definir.

**Qualidade da geração:** `certified` somente se as cinco fases L1 forem
certificadas; `provisional` se houver escala válida sem certificação
completa; `invalid`/`no_solution` se não houver escala utilizável. A
qualidade fica registrada por tentativa e não muda apenas porque alguém
aprovou a publicação.

### Atualização do histórico — proposta para decisão

O histórico deve ser construído por eventos idempotentes, não por somas
recalculadas em cada tela:

1. Geração e revisão não contabilizam K nem B.
2. O cadastro de uma escala publicada cria, se aprovado, uma expectativa
   planejada E identificada pela versão e política; isso pode ser um
   compromisso separado, ainda não consolidado em B.
3. Registros de execução alimentam `actual`; créditos alimentam K de
   acordo com a regra administrativa aprovada. Cada posto tem no máximo
   um evento de crédito e um de execução ativos; reversões apontam para o
   evento original.
4. No encerramento, uma operação transacional consolida expectativas e
   créditos aprovados uma única vez. Não consolidar escala provisória
   que foi rejeitada, substituída ou cancelada sem definir previamente
   qual parte permanece válida.
5. A próxima geração deriva K de eventos de crédito e B de eventos de
   expectativas separadamente. `actual` é usado para descanso, não para
   alterar silenciosamente o crédito.

O momento exato em que E se torna parte do baseline futuro não está
aprovado. Há três opções a deliberar:

- **Na publicação:** dá continuidade imediata às expectativas, mas exige
  reversão explícita se a escala for cancelada ou substituída.
- **No encerramento:** evita consolidar planejamento ainda não
  executado; pode deixar uma escala simultânea sem expectativa no
  baseline durante sua execução.
- **Reserva na publicação e consolidação no encerramento (proposta
  técnica):** geração futura inclui compromisso de períodos publicados
  ou em execução; cancelamento/substituição reverte a reserva, e o
  encerramento transforma-a em evento histórico idempotente. Requer
  aprovação das regras de sobreposição e de reversão.

### Decisões administrativas pendentes

| Tema | Alternativas que precisam de decisão |
|---|---|
| Crédito quando o escalado não executa | Manter crédito com a pessoa originalmente designada; transferir ao executor; ou regra por tipo de evento. O contrato técnico atual separa `credit` e `actual`, mas não é aprovação administrativa para todas as situações. |
| Venda, permuta e substituição involuntária | Definir quais eventos transferem crédito, quais só alteram executor, quem autoriza, que prazo/documento comprova e como desfazer uma operação. Não implementar operação real nesta etapa. |
| Expectativa E no histórico B | Publicação, encerramento ou reserva reversível; definir também como lidar com escala provisória aprovada. |
| Escala ainda em execução | Decidir se geração de período novo pode se sobrepor, se deve incluir compromissos publicados e se períodos consecutivos usam executores previstos ou confirmados no descanso. |
| Retificação após publicação | Quem autoriza, se reabre aprovação, como preservar versão anterior e se correção altera K/B/`actual` por evento compensatório. |
| Período substituído ou cancelado | Definir tratamento de designações e expectativas já reservadas, créditos já ocorridos e serviços efetivamente executados. |
| Fonte de verdade do efetivo | Definir responsáveis, identificadores estáveis, vigência de habilitações, datas de ingresso/desligamento e qualidade/completude do histórico. |
| Aprovação de escala provisória | Definir papel autorizado, advertências visíveis, critérios operacionais mínimos e se pode ser publicada antes da revisão humana. |
| Retenção e auditoria | Definir prazos, acesso, exportação, cópias de segurança e requisitos institucionais de privacidade. |

## Implementação da Etapa 9 — proposta

1. Decidir os itens de crédito/execução, consolidação de E, sobreposição
   e aprovação provisória listados acima.
2. Aprovar identificadores, estados, invariantes e o provedor/ambiente de
   persistência; não reutilizar nem aplicar automaticamente a migração
   da Passagem como se cobrisse escalas.
3. Escrever uma migração separada e testes transacionais/idempotentes
   com dados fictícios para cadastro, snapshots, versões, eventos
   credit/actual e reversões.
4. Implementar um serviço de backend que gere JSON v2 a partir de
   snapshots persistidos, valide hashes/contratos e registre resultado
   certificado ou provisório; ainda sem alterar o calendário do Portal.
5. Somente após testes de autorização, auditoria, concorrência e
   recuperação, propor a integração da tela com geração, revisão e
   publicação.

## Arquivos desta etapa

- Alterados: `escala-engine/src/abm_schedule_engine/solver.py`,
  `escala-engine/src/abm_schedule_engine/cli.py`,
  `escala-engine/schemas/generation-result.schema.json`,
  `escala-engine/tests/test_lexicographic.py` e
  `escala-engine/README.md`.
- Criados: `escala-engine/integration/reports/etapa-8-certified.json`,
  `escala-engine/integration/reports/etapa-8-operational.json` e este
  documento.
- Nenhum arquivo do frontend ou migração SQL foi alterado.
