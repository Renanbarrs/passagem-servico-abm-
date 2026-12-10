# Etapa 9 — Regras administrativas e histórico contínuo de escalas

> Registro histórico da Etapa 9: as descrições de implementação abaixo
> refletem aquele marco. Para o estado atual do Portal e das migrações,
> consulte [`ESTADO_ATUAL_E_CONTINUIDADE.md`](./ESTADO_ATUAL_E_CONTINUIDADE.md).

## 1. Objetivo e limites

Este documento consolida as regras informadas para o histórico de escalas
e propõe um modelo de persistência integrado ao Portal ABM. É uma
especificação para orientar decisões e a futura implementação persistente;
não cria tabelas, migrações, autenticação ou operações administrativas.

Na época da Etapa 9, o laboratório demonstrativo de três dezenas exercitava
regras fictícias em memória. Ele ainda não implementava publicação,
persistência nem as decisões administrativas pendentes naquele marco.
O solver, as funções objetivo e a ordem das fases não foram alterados; apenas
o laboratório usa uma tolerância interna CLARABEL própria, mantendo os gates
e as verificações independentes de certificação. Os exemplos abaixo são
fictícios.

## 2. Inventário de regras

### Regras já aprovadas para esta etapa

| Tema | Regra |
|---|---|
| Serviço normal | O designado recebe o crédito de justiça e executa o serviço. |
| Venda voluntária | O vendedor conserva o crédito; o comprador assume a execução. |
| Permuta voluntária | Cada militar conserva o crédito da designação original; a execução troca entre os envolvidos. |
| Substituição involuntária por atestado | O substituto recebe o crédito e assume a execução. |
| Descanso | A distância mínima de quatro dias é verificada pela pessoa responsável pela execução, incluindo a fronteira entre períodos. |
| Férias | Durante a ausência, a pessoa não concorre. Após o retorno, concorre normalmente, sem bônus artificial. |
| Ingresso | O militar concorre a partir da data de entrada e não recebe dívida histórica fictícia. |
| Continuidade | Créditos e expectativas não são zerados a cada dezena. |

As regras de venda, permuta e atestado definem o efeito sobre crédito e
execução. Ainda é necessário aprovar quem pode autorizar cada evento, a
evidência exigida, os prazos e o procedimento de correção.

### Decisões administrativas ainda necessárias

1. Se uma escala publicada for cancelada, parcialmente executada ou
   substituída, qual parcela das expectativas continua válida.
2. O que fazer com um serviço que não foi executado e não teve
   substituição confirmada.
3. Quem autoriza venda, permuta, substituição por atestado, retificação,
   cancelamento e publicação provisória; quais documentos e prazos são
   exigidos.
4. Se períodos com datas sobrepostas podem ser publicados quando não há
   vaga idêntica, e como tratar conflitos de pessoa entre essas escalas.
5. Se o perfil `Administrador` existente será a autoridade de aprovação
   de escala e de publicação provisória, e se são necessárias
   segregação de funções ou dupla aprovação.
6. Quem é a fonte de verdade de ingresso, desligamento, habilitação,
   férias e demais indisponibilidades, e como são corrigidos seus dados.
7. Se há duração máxima do período, e se a prioridade secundária de
   retorno de indisponibilidade será alterada. Esta etapa não introduz
   bônus de retorno.
8. Regras de retenção, acesso e recuperação dos registros de auditoria.

As recomendações marcadas como proposta técnica abaixo não se tornam
política institucional até serem aprovadas.

## 3. Semântica contábil

Os contadores são separados por militar e função (`auxiliary` e
`driver`). O total é derivado da soma das funções; não deve ser
armazenado como um terceiro contador independente.

- **K — crédito histórico confirmado:** soma dos créditos de justiça
  efetivados para a pessoa e função. Um evento de execução não cria
  crédito automaticamente: aplica-se a regra do tipo de designação ou
  operação.
- **B — expectativa histórica consolidada:** soma exata das
  oportunidades proporcionais reconhecidas em períodos encerrados.
  Valores permanecem racionais, sem arredondamento a cada dezena.
- **E — expectativa do período em geração:** expectativas exatas
  calculadas para o novo período a partir das marginais diárias e de Q.
  E pertence à tentativa/versão de entrada; não é K e ainda não é B
  consolidado.
- **`credit`:** pessoa à qual a regra administrativa atribui o crédito
  de uma vaga. Em uma venda é o vendedor; em uma permuta é quem recebeu
  originalmente a vaga; em uma substituição involuntária por atestado é
  o substituto.
- **`actual`:** pessoa que executou, ou está comprometida a executar, a
  vaga. É esta pessoa que determina o descanso.

Para geração subsequente, a projeção recomendada é:

```text
K_entrada = K_consolidado + K_reservado_de_escalas_publicadas
B_entrada = B_consolidado + E_reservada_de_escalas_publicadas
E_novo    = expectativa calculada para o período que está sendo gerado
```

O motor avalia a escala nova a partir de `K_entrada`, `B_entrada` e
`E_novo`; não se deve somar uma reserva também ao histórico consolidado.
Serviços futuros de escalas publicadas entram na projeção de descanso
como compromissos de execução, não como afirmação de que já foram
executados.

### Reserva e consolidação — proposta técnica a aprovar

1. Geração, revisão e aprovação sem publicação não alteram K nem B e
   não criam compromissos ativos para outra geração.
2. Na publicação, criar reservas identificadas pela versão publicada:
   créditos projetados por vaga e E projetada por militar/função.
3. A geração seguinte usa as reservas ativas uma vez, junto aos valores
   consolidados. As reservas são por versão ativa, não por cada tentativa
   ou revisão histórica.
4. Quando uma execução é confirmada, transferir atomicamente o crédito
   projetado aplicável para K confirmado e registrar `actual`. O saldo
   efetivo projetado não muda se o fato confirmado corresponde ao
   compromisso.
5. No encerramento, transferir E reservada para B consolidado sem mudar
   o total efetivo. A transição remove a reserva e adiciona exatamente a
   mesma fração a B, na mesma transação.
6. Uma reserva cancelada ou substituída é compensada por evento
   negativo ligado à reserva original. Não apagar nem editar o evento
   histórico.
7. Não liberar automaticamente expectativa ou crédito de serviço não
   executado: o caso deve ficar pendente de uma decisão autorizada até
   haver política para cancelamento, falta ou substituição.

Esse ciclo mantém continuidade para gerar a dezena seguinte antes de a
anterior terminar. Também evita contar simultaneamente uma expectativa
reservada e a mesma expectativa consolidada. A aprovação institucional
deve decidir a reserva na publicação e o tratamento de cancelamentos
antes de sua implementação.

## 4. Entidades e relacionamentos propostos

Os nomes abaixo são conceituais. A migração PostgreSQL inicial existente
é exclusiva da Passagem de Serviço e não contém estas estruturas.

```mermaid
erDiagram
    PROFILES ||--o{ AUDIT_EVENTS : pratica
    PERSONNEL ||--o{ PERSONNEL_NAME_HISTORY : possui
    PERSONNEL ||--o{ ELIGIBILITY_PERIODS : habilitado
    PERSONNEL ||--o{ UNAVAILABILITIES : indisponivel
    ROSTER_PERIODS ||--o{ ROSTER_VERSIONS : possui
    ROSTER_VERSIONS ||--o| GENERATION_RUNS : origem
    GENERATION_RUNS ||--o{ GENERATION_SNAPSHOTS : congela
    ROSTER_VERSIONS ||--o{ ROSTER_ASSIGNMENTS : contem
    PERSONNEL ||--o{ ROSTER_ASSIGNMENTS : designado
    ROSTER_ASSIGNMENTS ||--o{ ASSIGNMENT_EVENTS : alteracao
    ROSTER_ASSIGNMENTS ||--o{ EXECUTION_EVENTS : execucao
    ROSTER_ASSIGNMENTS ||--o{ CREDIT_LEDGER : contabiliza
    ROSTER_VERSIONS ||--o{ EXPECTATION_LEDGER : reserva
    ROSTER_VERSIONS ||--o{ APPROVAL_EVENTS : aprovada
    ROSTER_VERSIONS ||--o{ PUBLICATION_EVENTS : publicada
    AUDIT_EVENTS }o--|| PROFILES : autor
```

| Entidade | Conteúdo e invariantes propostos |
|---|---|
| `personnel` | UUID estável, identificador institucional se autorizado, estado e datas de ingresso/desligamento. Desativar, não reutilizar nem apagar pessoas referenciadas. |
| `personnel_name_history` | Nome/posto e vigência, para manter o cadastro atual separado dos snapshots antigos. |
| `eligibility_periods` | Pessoa, função, início/fim de validade, autor e proveniência; vigências incompatíveis não podem se sobrepor. |
| `unavailabilities` | Pessoa, tipo, período inclusivo, estado e proveniência; férias e outras ausências não apagam o histórico. |
| `roster_periods` | Período lógico, estado administrativo, versão publicada ativa e revisão de concorrência. |
| `roster_versions` | Snapshot imutável, versão anterior, autor, motivo e referência à tentativa de geração. Retificação cria nova versão. |
| `generation_runs` | Entrada v2 ou contrato futuro, payload canônico e SHA-256, snapshots de efetivo/habilitação/ausência/histórico, Q, versão do contrato e motor, configuração, tempos, status, bounds, objetivos e certificado. |
| `generation_snapshots` | Conteúdo suficiente para reproduzir a solicitação, incluindo K, B, E, `credit`, `actual`, marginais e disponibilidades. |
| `roster_assignments` | Uma vaga por versão/data/função, pessoa designada e snapshot de identidade. A designação original nunca é sobrescrita por venda ou permuta. |
| `assignment_events` | Venda, permuta, atestado, retificação, cancelamento e reversão, com participantes, efeitos separados em crédito e execução, autor, data, justificativa e referência documental. |
| `execution_events` | Serviço esperado, execução confirmada, pessoa executora e instante; correções são eventos compensatórios, não substituições silenciosas. |
| `credit_ledger` | Eventos de K por pessoa/função, com valor inteiro assinado, reserva/confirmação/reversão, origem e chave de idempotência. |
| `expectation_ledger` | E/B por pessoa/função com numerador e denominador exatos, Q, período, versão de entrada, reserva/consolidação/reversão e origem. |
| `approval_events` | Decisão, ator, instante, versão exata, qualidade matemática observada, justificativa e autorização explícita para provisória. |
| `publication_events` | Versão publicada, autor/data, hash, aprovação que a autorizou e eventos de substituição/cancelamento. |
| `audit_events` | Ator, instante, entidade, ação, valores anteriores/novos, justificativa e correlation ID; append-only e sem segredos. |

`profiles` é identidade de acesso ao Portal; `personnel` é o cadastro dos
participantes operacionais. Uma pessoa pode existir sem conta. A
identidade de quem praticou uma ação referencia o perfil autenticado e
mantém também snapshot legível quando necessário.

### Restrições de integridade

- IDs de militares não são reutilizados; nomes são snapshots nas versões
  e eventos antigos.
- `UNIQUE (roster_version_id, service_date, role)` impede duas pessoas
  na mesma vaga da versão.
- Para publicações ativas, uma vaga `(service_date, role)` só pode ter
  uma reivindicação. A substituição da versão e a troca da reivindicação
  são atômicas.
- Uma pessoa não pode executar duas funções no mesmo dia nem ficar a
  menos de quatro dias de outra execução ativa, incluindo períodos
  diferentes.
- Uma designação tem no máximo um crédito efetivo e uma execução
  efetiva; eventos corretivos revertem a origem e criam o efeito novo.
- Reservas de E são únicas por versão, militar, função e política. K,
  B, reservas e reversões têm chave de idempotência única.
- Numeradores não negativos para expectativas armazenadas, denominador
  positivo; registrar frações exatas e reduzir a forma canônica.
- Operações de publicação, troca de versão, reserva de K/E, auditoria e
  reivindicações de vagas são uma única transação.
- A unicidade de uma vaga pode ser protegida por índice/constraint; o
  descanso de quatro dias entre datas requer validação transacional sob
  lock/isolamento apropriado, pois envolve várias linhas e períodos.
- Eventos contábeis e auditoria não são apagados por edição comum.

## 5. Ciclo de vida e lançamentos

Estado administrativo e qualidade matemática são dimensões distintas.

```text
rascunho → gerada → aguardando aprovação → aprovada → publicada
                                                   → em execução → encerrada
                                                   → retificada/substituída
```

Qualidade registrada na tentativa, sem ser alterada por aprovação:

| Qualidade | Regra |
|---|---|
| `certified` | Cadeia PoC/conversão/motor validada e todas as fases requeridas certificadas. |
| `provisional` | Escala operacionalmente válida, mas sem prova completa de otimalidade. |
| `infeasible` | Inviabilidade comprovada, sem escala publicável. |
| `undetermined` | Não há solução validada ou a determinação/certificação não foi concluída. A causa técnica deve ser preservada. |

Uma mudança manual após a geração deixa os objetivos e o certificado
associados à versão anterior. A versão alterada precisa de validação
independente e não pode herdar silenciosamente a qualidade matemática.

### Fluxo proposto

1. **Gerar:** congelar os dados e o histórico efetivos; calcular a PoC e
   o motor; registrar entrada, hashes, resultados, limitações e versão
   candidata. Não contabilizar K/B nem reservar compromissos.
2. **Revisar:** qualquer ajuste cria versão nova. Se mudar uma entrada
   matemática, rodar novamente ou classificar o resultado como não
   determinado/provisório após validação independente.
3. **Aprovar:** registrar decisão contra o ID e hash exatos da versão.
   Aprovação administrativa não cria nem promove certificado
   matemático.
4. **Publicar:** em transação, confirmar que os dados usados continuam
   atuais, adquirir reivindicações de vagas, criar reservas de crédito e
   E para a versão ativa, registrar publicação e auditoria.
5. **Executar:** eventos de venda, permuta e atestado preservam
   designação original e deixam explícitos `credit` e executor
   projetados. Confirmar a execução separadamente.
6. **Encerrar:** exigir que as execuções tenham estado resolvido ou
   decisão autorizada documentada; transferir reservas de K e E para
   os totais consolidados de forma idempotente.
7. **Corrigir:** estornar por evento compensatório e registrar novo
   evento na mesma transação com autor, justificativa, valor anterior e
   novo. Nunca apagar a versão publicada nem reescrever seu relatório.

### Publicação provisória

Proposta de controle explícito:

- Somente uma pessoa autenticada com autorização administrativa
  confirmada no servidor pode solicitar a publicação provisória.
- A confirmação exige justificativa não vazia, instante, ator, hash da
  versão e qualidade/status detalhado das fases. Registrar tudo em
  `approval_events`, `publication_events` e `audit_events`.
- Antes de permitir, validar restrições duras, habilitações, descanso,
  consistência das datas/IDs, versão atual do histórico e ausência de
  conflito com vagas publicadas.
- Mostrar permanentemente “Provisória — otimalidade não comprovada” na
  aprovação, publicação, calendário e relatórios.
- A aprovação não altera `FEASIBLE` para `OPTIMAL`, não preenche fases
  não certificadas e não atualiza baseline por si só.

A autoridade competente, eventual dupla aprovação e critérios mínimos
de publicação provisória ainda dependem de aprovação institucional.

## 6. Períodos consecutivos, mudanças e concorrência

### Dezena publicada ainda não encerrada

É permitido preparar a dezena seguinte sem aguardar o encerramento da
anterior, desde que os períodos sejam consecutivos e não haja conflito
de vaga. A geração seguinte deve incluir:

1. K e B consolidados;
2. reservas de crédito e expectativa da versão publicada ativa;
3. compromissos de execução futuros, inclusive a pessoa atualizada por
   venda, permuta ou substituição;
4. E próprio da nova dezena, sem incorporar novamente a reserva antiga
   como se fosse expectativa nova.

Quando o período antigo encerra, a transferência de reservas para
valores consolidados não altera os totais usados por uma geração que
continua válida. Se um fato real divergir do compromisso projetado, o
hash do histórico efetivo muda e a geração pendente de aprovação fica
obsoleta.

### Venda, substituição e descanso

Venda e permuta atualizam a pessoa projetada em `actual`, mas não mudam
o titular de crédito definido pela regra aprovada. A substituição por
atestado muda `credit` e `actual` para o substituto. Revalidar quatro
dias contra execuções confirmadas e compromissos publicados após cada
alteração; não presumir validade só porque a escala original era válida.

### Publicação concorrente e períodos sobrepostos

- Uma escala publicada e ainda ativa é fonte de compromissos, não pode
  ser apagada ao gerar a próxima.
- Rejeitar publicação se outra versão ativa reivindicar a mesma data e
  função, se houver dupla função na mesma data ou violação do descanso.
- A regra funcional suporta a preparação de períodos consecutivos não
  sobrepostos. Permitir períodos com datas sobrepostas, ainda que sem
  vaga duplicada, continua pendente de decisão; até lá, bloquear a
  publicação sobreposta.
- Venda ou substituição futura atualiza a reivindicação de execução e
  as próximas validações, mas não libera a vaga já publicada para uma
  segunda escala.

### Retificação

Criar uma versão nova ligada à anterior e justificar o motivo. Validar
vagas, descanso, aprovações, reservas, resultados matemáticos e eventos
já confirmados antes de trocar a versão ativa. Reservas antigas são
revertidas e as novas criadas atomicamente. Serviços já executados
permanecem fatos históricos; qualquer correção posterior usa evento
compensatório. O crédito de uma retificação administrativa simples,
especialmente após a publicação ou execução, ainda requer regra
administrativa explícita.

### Histórico alterado entre geração e aprovação

Cada geração registra snapshot canônico e hash dos dados que influenciam
K, B, E, elegibilidade, ausências, descanso, compromissos ativos e
contratos/configurações do motor. No momento de aprovar/publicar, o
servidor recalcula a versão efetiva e compara o hash e as reivindicações
de vaga. Divergência bloqueia a operação e requer nova geração/revisão;
não atualizar o snapshot antigo.

Use revisão otimista/CAS e transação serializável ou lock equivalente na
publicação. A comparação deve considerar o conteúdo efetivo, não apenas
um contador de revisão: transferir uma reserva para consolidado sem
alterar K/B efetivos não torna uma escala obsoleta; mudar executor,
crédito, expectativa, elegibilidade ou descanso torna.

## 7. Integração com o Portal e limite do contrato v2

### Estado verificado à época da Etapa 9

- O Portal está em `passagem-servico-abm/`, com Next.js App Router,
  React, TypeScript e Tailwind. A aplicação contém Início, QIS,
  Escalas, Avisos e Nova Passagem.
- Na fotografia desta etapa, QIS, Escalas e Avisos eram demonstrações em
  `localStorage`; a Passagem mantinha dados temporários. Ainda não havia
  rotas API nem conexão a banco/autenticação. Etapas posteriores mudaram
  esse estado; consulte `docs/ESTADO_ATUAL_E_CONTINUIDADE.md`.
- Existe somente
  `passagem-servico-abm/database/migrations/0001_service_passages.sql`,
  ainda não aplicada e limitada à Passagem.
- `escala-engine/` é um pacote Python/OR-Tools independente, com CLI,
  JSON v2 e adaptador experimental local. O contrato não grava dados e
  não liga o motor à tela.

### Limite confirmado do JSON v2

O schema v2 contém `historical_services` com `credit` e `actual`; a
validação exige que as duas datas sejam anteriores ao início do período
solicitado. Ele não possui estado/proveniência que diferencie execução
confirmada de compromisso futuro publicado.

Em uma dezena consecutiva não sobreposta, datas dos compromissos
anteriores ficam antes do início da próxima e passam pela validação de
datas. Isso **não** os transforma em serviços já executados. Serializá-los
como histórico `actual` sem marcar a origem seria semanticamente
ambíguo, embora a matemática de descanso precise considerar o executor
projetado. Períodos sobrepostos não cabem nessa representação: datas de
compromisso dentro do novo período são rejeitadas como histórico.

Antes do uso persistente, evoluir o contrato de modo compatível para
representar explicitamente serviços executados e compromissos ativos,
com origem/estado e sem dupla contagem. Alternativas: uma versão nova do
JSON com `committed_services` separado, ou um envelope versionado de
entrada que preserve compromissos e permita ao adaptador produzir o
modelo do solver com semântica auditável. Não alterar silenciosamente o
significado de `historical_services` v2.

### Arquitetura mínima proposta

1. Manter o Portal como aplicação existente; não criar outro produto ou
   banco paralelo.
2. Depois de escolher provedor e autorização, criar um serviço de
   domínio/server-only que carregue snapshots, valide regras
   transacionais e chame o adaptador Python.
3. Manter o contrato JSON como fronteira explícita entre TypeScript e
   Python, com versão, hash, timeout, captura de saída/erro e validação
   de schema. Não expor credenciais ou executar o solver no navegador.
4. Começar com backend do próprio Portal e processo Python controlado no
   mesmo ambiente somente se a hospedagem suportar Python/OR-Tools. Uma
   fila/worker separado só será necessária se medições de latência,
   duração ou isolamento operacional justificarem; não assumir
   microserviços.
5. Persistir tentativa e snapshots antes de integrar calendário,
   aprovação ou publicação. A interface futura consulta uma API
   autorizada; não lê/atualiza o ledger diretamente.

## 8. Exemplos fictícios verificáveis

Os exemplos usam três participantes fictícios (`A01`, `B02`, `C03`) e
somente Auxiliar, salvo indicação. `K`/`B` indicam valores consolidados;
`Kᵣ`/`Bᵣ` são reservas ativas. `credit` e `actual` mostram as pessoas
associadas à vaga. As frações são exatas.

### 8.1 Duas dezenas consecutivas e geração com a primeira pendente

Antes da dezena 1:

| Militar | K confirmado | B consolidado |
|---|---:|---:|
| A01 | 2 | 2 |
| B02 | 1 | 1 |
| C03 | 0 | 0 |

Dezena 1: `E=(1,1,1)`; designações nos dias 1, 5 e 9 para A01, B02 e
C03, respectivamente. Depois da publicação, mas antes das execuções:

| Vaga | `credit` reservado | `actual` comprometido |
|---|---|---|
| Dia 1 | A01 | A01 |
| Dia 5 | B02 | B02 |
| Dia 9 | C03 | C03 |

| Militar | K | Kᵣ | K efetivo | B | E/Bᵣ | B efetivo |
|---|---:|---:|---:|---:|---:|---:|
| A01 | 2 | 1 | 3 | 2 | 1 | 3 |
| B02 | 1 | 1 | 2 | 1 | 1 | 2 |
| C03 | 0 | 1 | 1 | 0 | 1 | 1 |

Ao gerar a dezena 2 antes de encerrar a primeira, a entrada é
`K=(3,2,1)`, `B=(3,2,1)` e `E₂=(1,1,1)`. A dezena 2 designa A01 no dia
11, B02 no dia 15 e C03 no dia 19. Cada intervalo com a dezena anterior
é de pelo menos quatro dias. Após as execuções e o encerramento da
dezena 1, as reservas viram valores consolidados sem mudar os totais
efetivos. Após a dezena 2:

| Vaga | `credit` | `actual` confirmado |
|---|---|---|
| Dia 11 | A01 | A01 |
| Dia 15 | B02 | B02 |
| Dia 19 | C03 | C03 |

| Militar | K após duas dezenas | B após duas dezenas | K − B |
|---|---:|---:|---:|
| A01 | 4 | 4 | 0 |
| B02 | 3 | 3 | 0 |
| C03 | 2 | 2 | 0 |

Cada período adicionou três créditos e três expectativas; nenhum
contador foi reiniciado.

### 8.2 Venda voluntária

Vaga de Auxiliar no dia 12, designação original A01 e comprador B02;
`E_A01=1`, `E_B02=0`.

| Momento | K confirmado A/B | Crédito da vaga | Execução da vaga | B consolidado A/B |
|---|---|---|---|---|
| Antes da publicação | 0 / 0 | — | — | 0 / 0 |
| Publicada | 0 / 0; reserva A01 +1 | A01 | A01 previsto | 0 / 0; reserva E A01=1 |
| Venda autorizada | sem mudança; reserva continua A01 +1 | A01 | B02 previsto | sem mudança |
| Serviço confirmado e período encerrado | 1 / 0 | A01 | B02 confirmado | 1 / 0 |

Assim, K de A01 aumenta, o descanso é de B02, e E de A01 é consolidada
uma vez. A venda não é lançada como segundo crédito para B02.

### 8.3 Permuta voluntária

Vagas nos dias 1 e 5, originalmente A01 e B02. A diferença entre as
datas é exatamente quatro dias.

| Momento | Vaga dia 1: `credit` / `actual` | Vaga dia 5: `credit` / `actual` | K após execução |
|---|---|---|---|
| Publicação | A01 / A01 | B02 / B02 | A01=1, B02=1 |
| Permuta | A01 / B02 | B02 / A01 | A01=1, B02=1 |

Com `E_A01=1` e `E_B02=1`, B consolidado é `0/0` antes do período e
`1/1` depois do encerramento, independentemente da permuta. O descanso
é validado para B02 no dia 1 e A01 no dia 5; cada um executa uma vez,
sem violar a distância mínima.

### 8.4 Substituição involuntária por atestado

Vaga no dia 12, originalmente A01, com substituto B02. No registro
autorizado, os dois campos mudam para o substituto. Para este exemplo,
`E_A01=1` e `E_B02=0`.

| Momento | Kᵣ A01/B02 | `credit` | `actual` | B consolidado A01/B02 |
|---|---|---|---|---|
| Publicação | 1 / 0 | A01 | A01 previsto | 0 / 0 |
| Atestado e substituição registrados | 0 / 1 | B02 | B02 previsto | 0 / 0 |
| Execução e encerramento confirmados | K confirmado 0 / 1 | B02 | B02 confirmado | 1 / 0 |

O evento guarda a designação original, o atestado/referência autorizada,
o autor, a data e os efeitos. Não se cria crédito para ambos.

### 8.5 Retorno de férias e ingresso no meio do período

**Retorno:** A01 está indisponível nos dias 1 a 5 e retorna no dia 6.
Antes: `K=0`, `B=0`. Durante a ausência, a marginal de A01 é zero.
Depois do retorno, ele volta a concorrer normalmente. Se a PoC calcular
`E=1/4` para A01 no período ilustrativo, somente essa fração é reservada
e depois consolidada; não há bônus artificial. Sem designação executada,
`K` permanece zero, `credit` não existe e `actual` não existe.

**Ingresso:** C03 ingressa no dia 6, sem serviço nem histórico anterior.
Na entrada: `K=0`, `B=0`; as oportunidades antes do ingresso não geram
expectativa nem dívida. Se as oportunidades elegíveis após o ingresso
resultarem em `E=1/5`, o período publicado reserva/consolida `B=1/5`.
Sem designação, `credit` e `actual` não existem e `K` continua zero.
Qualquer crédito exige uma designação e execução segundo a regra normal.

### 8.6 Retificação de escala publicada

Versão 1 reserva uma vaga de A01 no dia 15 e E inalterada para o período.
Antes de executar, uma retificação administrativa autorizada designa
B02 em nova versão. A versão 1 permanece consultável.

| Momento | Kᵣ A01/B02 | `credit` ativo | `actual` ativo | E reservada |
|---|---|---|---|---|
| Versão 1 publicada | 1 / 0 | A01 | A01 | Snapshot E da versão 1 |
| Retificação atômica para versão 2 | 0 / 1 | B02 | B02 | A mesma E, uma única reserva ativa |
| Após execução e encerramento | K confirmado 0 / 1 | B02 | B02 confirmado | Transferida uma vez para B |

Se a alteração for uma venda, aplica-se o exemplo 8.2 em vez de trocar
o titular de crédito. A autorização e o efeito de retificação após
execução permanecem sujeitos à política administrativa.

### 8.7 Repetição idempotente

Considere a publicação do exemplo 8.2. A chave de reserva de crédito
inclui a versão/atribuição e a transição de publicação; a de expectativa
inclui versão, militar, função e política.

| Operação | Antes | Primeira chamada | Repetição com a mesma chave |
|---|---|---|---|
| Reservar crédito A01 | Kᵣ=0; sem novo `credit` | Kᵣ=1; `credit=A01`, `actual=A01` previsto | Retorna o lançamento existente; Kᵣ continua 1 e há uma vaga |
| Reservar E A01=1 | Bᵣ=0 | Bᵣ=1 | Retorna o lançamento existente; Bᵣ continua 1 |
| Confirmar serviço uma vez | K=0, Kᵣ=1; `credit=A01`, `actual=A01` previsto | K=1, Kᵣ=0; `actual=A01` confirmado | Retorna a confirmação existente; K=1 e há um `actual` |

Constraints únicas no banco são a última proteção contra chamadas
concorrentes; a aplicação também deve aceitar a repetição da mesma
requisição sem criar novo efeito.

### 8.8 Histórico alterado entre geração e aprovação

Uma geração foi calculada com `K_A01=2`, `B_A01=1/2` e hash `H1`.
Antes da aprovação, uma execução anterior é confirmada com crédito para
A01.

| Momento | K confirmado A01 | B consolidado A01 | `credit` / `actual` adicional | Hash |
|---|---:|---:|---|---|
| Geração | 2 | 1/2 | Nenhum | H1 |
| Histórico atualizado | 3 | 1/2 | A01 / A01 confirmado | H2 |
| Tentativa de aprovar H1 | 3 | 1/2 | Mantido | H1 ≠ H2: bloqueada |
| Nova geração | 3 | 1/2 | Incluído no snapshot | H2 |

O resultado anterior não é reescrito; a nova tentativa usa o histórico
atual.

## 9. Riscos e incompatibilidades

1. **Semântica do contrato:** JSON v2 não distingue atual confirmado de
   compromisso publicado. Não usar essa lacuna para marcar planejamento
   como execução real; evoluir o contrato antes da integração
   persistente.
2. **Sobreposição:** JSON v2 rejeita histórico com datas no período novo.
   Períodos sobrepostos não têm representação segura neste contrato.
3. **Expectativa versus crédito:** um único contador ou lançamento
   agregado causaria dupla contabilização; K e B/E precisam de origens,
   buckets e eventos distintos.
4. **Alterações depois da geração:** sem hash de snapshot e verificação
   transacional, seria possível publicar uma escala calculada para
   habilitações, histórico ou indisponibilidades obsoletos.
5. **Concorrência:** duas aprovações simultâneas podem reivindicar a
   mesma vaga ou ultrapassar descanso; validação precisa ocorrer na
   publicação, não apenas na geração.
6. **Correção retroativa:** alterar execução/crédito passado pode mudar
   resultados de dezenas seguintes; exigir eventos compensatórios e
   avaliação de impacto, nunca reescrita silenciosa.
7. **Provisória versus aprovada:** risco de usuários confundirem
   autorização administrativa com prova matemática; qualidade precisa
   ser imutável e visível em todas as telas/relatórios.
8. **Dados pessoais:** nomes, habilitações, férias e atestados exigem
   minimização, autorização, retenção e armazenamento aprovados antes de
   qualquer dado real.

## 10. Plano objetivo da Etapa 10

### Portão 0 — decisões antes da migração

Confirmar por escrito: momento de reserva/consolidação de E; crédito e
expectativa em cancelamento ou falta; autorização e evidência de cada
operação; tratamento de retificação após execução; períodos
sobrepostos; autoridade/dupla aprovação provisória; provedor, identidade,
retenção, backup e recuperação. Não avançar para persistência real com
essas regras indefinidas.

### Portão 1 — primeira camada de persistência, com dados fictícios

1. Criar uma migração separada e versionada para cadastro de militares,
   habilitações, indisponibilidades, períodos/versões, tentativas,
   designações e auditoria.
2. Adicionar ledger separado de crédito e expectativa, incluindo reserva,
   consolidação, estorno e chaves idempotentes.
3. Implementar transações de reserva/publicação/encerramento e
   reivindicação de vagas; validar datas, elegibilidade, IDs, descanso,
   unicidade e snapshots.
4. Testar replay idempotente, rollback, concorrência, correção
   compensatória, retificação, histórico obsoleto e os dez exemplos
   desta etapa com fixtures fictícios.
5. Não gravar resultados de produção nem conectar frontend enquanto
   autorização, recuperação e validação de transações não estiverem
   aprovadas.

### Portão 2 — contrato e serviço do motor

1. Especificar e testar a representação explícita de compromissos
   publicados versus execuções confirmadas antes de usar escalas
   consecutivas em produção.
2. Manter a fronteira TypeScript/Python por JSON versionado e validado;
   registrar hashes, versão do motor, orçamento, status, certificados e
   escala.
3. Executar primeiro como serviço de backend sem calendário/UI.
   Escolher processo local controlado ou worker apenas após validar o
   ambiente de hospedagem e medir duração/isolamento.
4. Só então decidir a integração com a tela de Escalas, autorização,
   aprovação/publicação e operação institucional.

Não há migração definitiva nem implementação das operações persistentes
propostas na Etapa 9. O laboratório citado acima é independente e não
substitui nenhum dos portões de decisão desta especificação.
