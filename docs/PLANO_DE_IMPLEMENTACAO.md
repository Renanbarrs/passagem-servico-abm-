# Plano de implementação --- Portal ABM

O desenvolvimento será feito em etapas pequenas, verificáveis e
didáticas. Documentos históricos citam os protótipos HTML v0.8 (visual) e
v0.6 (funcional da Passagem), mas os arquivos não estão presentes neste
checkout. Nenhum protótipo deve ser tratado como sistema de produção.

## Etapa 0 --- Scaffold e entendimento

**Status: concluída.** Next.js com App Router, TypeScript, Tailwind e
ESLint foi criado e executa localmente.

## Etapa 1 --- Shell e documentação

**Status: concluída para a demonstração atual.**

-   Criar navegação compartilhada e responsiva.
-   Manter acessível a rota existente `/nova-passagem`.
-   Marcar módulos ainda não implementados como indisponíveis.
-   Alinhar README, requisitos, plano e instruções com o escopo do
    Portal v0.8.
-   Não configurar banco, autenticação ou serviços externos nesta etapa.

**Pronto quando:** início, QIS e Nova passagem usam a mesma moldura
responsiva; rotas e fluxos existentes continuam funcionais; lint/build
passam.

## Etapa 2 --- QIS

-   **Demonstração local atual:** tipos de dados, regras e repositório
    estão separados da interface; o administrador de demonstração edita
    o QIS em uma grade de horários compartilhados e dias úteis,
    incluindo inserção, remoção e reordenação de linhas. Rascunhos e
    snapshots de versões são armazenados no navegador; a alternância
    Usuário/Administrador serve apenas para testar a interface.
-   O modelo semanal apresenta horários fictícios pré-preenchidos,
    campos editáveis por célula e uma faixa de intervalo compartilhada.
    A migração local de dados da estrutura anterior agrupa atividades
    por faixa horária e preserva atividades repetidas em linhas
    separadas.
-   O período do QIS é uma semana completa de segunda a sexta; a semana
    atual é sugerida ao criar e outras semanas podem ser selecionadas.
    Campos de atividade oferecem sugestões genéricas com texto livre.
-   A publicação demonstrativa registra somente metadados fictícios e
    não valida arquivo/assinatura. Não é uma publicação oficial.
-   Próximo: escolher e implementar uma fonte de dados aprovada,
    autenticação e autorização de servidor antes de tratar a publicação
    como funcionalidade real.
-   Integrar arquivo PDF assinado real, acesso privado e versionamento
    persistente depois de definir a arquitetura e testar com dados
    fictícios.
-   O PDF complementa e não substitui a rotina legível no portal.

## Etapa 3 --- Escalas de Serviço

-   **Interface atual:** calendário mensal e designações manuais fictícias
    no `localStorage`; a data inicial da Passagem recebe sugestão editável.
    Isso continua separado das escalas geradas.
-   A data inicial da Nova Passagem consulta a designação local e aplica
    sugestões editáveis. Alterações na escala não reescrevem dados que já
    foram copiados para o formulário da passagem.
-   **Integração experimental atual:** o Portal consulta participantes
    fictícios do cadastro central, chama o motor Python local por um worker
    fixo e valida o resultado antes de mostrá-lo. O Oficial de Dia permanece
    manual. Tarefas em andamento ficam em memória; resultados só são
    persistidos como rascunhos experimentais por ação explícita.
-   Revisão e decisões experimentais de Escalas usam Better Auth e
    PostgreSQL local. Isso não publica designações, não atualiza K/B oficial
    e não representa obrigação real de serviço.
-   `escala-engine/` continua sendo um pacote Python + OR-Tools CP-SAT com
    contrato JSON e matemática própria. Em Python 3.14.10, a suíte inicial
    documentada passou e o exemplo fictício de dez dias retornou `OPTIMAL`
    nas três prioridades; consulte o README do motor para a validação mais
    recente. Não alterar a matemática durante tarefas dos módulos do Portal.
    Python 3.15 não é compatível com os wheels Windows do OR-Tools
    consultados; a instalação local deve usar ambiente virtual com Python
    >=3.10 e <3.15. A revisão técnica inicial adicionou proteção testada
    para limites numéricos do CP-SAT, alinhou a validação com os schemas
    e rejeita vagas/pessoas duplicadas no histórico completo. A
    distribuição semanal e a preferência por intervalos de 8 dias foram
    aprovadas como prioridades lexicográficas após a justiça global. A
    suíte e o exemplo JSON passaram; ainda definir origem confiável para
    garantir completude histórica e o bônus de retorno.
-   O solver implementa justiça global `J = 100 * J_total + 35 *
    (J_auxiliar + J_condutor)`, expectativa total literal `2/N`,
    expectativas por função `1/N_função`, distribuição semanal e
    preferência por oito dias entre datas, mantendo três dias completos
    como descanso mínimo obrigatório. O bônus de retorno após
    indisponibilidade permanece pendente de definição.
-   Os critérios matemáticos e as integrações existentes não autorizam
    publicação. Mantenha Escalas em desenvolvimento paralelo e não deixe o
    motor substituir o avanço dos demais módulos.

## Etapa 4 --- Avisos e Determinações

-   **Demonstração local atual:** mural com pesquisa, filtros por tipo,
    ordenação por fixação e data, formulário de publicação, validade
    visível e ações demonstrativas de edição, exclusão e fixação.
-   A seleção de anexo não envia nem guarda arquivo; validação confiável,
    armazenamento privado e autorização ainda são requisitos futuros.
-   Qualquer usuário pode publicar qualquer um dos dois tipos, conforme
    regra aprovada. A demonstração local não oferece autenticação ou
    autorização institucional; o Portal tem apenas login e perfis
    provisórios de desenvolvimento.
-   Definir política de retenção e consulta de conteúdo expirado antes da
    persistência definitiva.

## Etapa 5 --- Completar a Passagem

-   **Demonstração local atual:** a etapa Alterações aceita ocorrências
    com as categorias padrão e a confirmação exclusiva de `Sem
    alteração`, além de campos opcionais de providências para Frota,
    Patrimônio e Pessoal. A conferência exibe o resumo e destaca pendências.
-   **Persistência de rascunhos (Etapa 16):** o formulário completo pode
    salvar estado parcial no PostgreSQL local, listar, reabrir e continuar
    um rascunho. A gravação conserva UUIDs e snapshots do cadastro central
    e usa controle de versão/idempotência. Isso não finaliza nem publica a
    passagem.
-   **Finalização local (Etapa 18):** o proprietário finaliza o próprio
    rascunho após validação no servidor e confirmação explícita. O sistema
    grava o registro completo relacional em uma transação, liga-o ao snapshot
    JSONB e bloqueia edição comum. A migração aditiva 0009 foi aplicada ao
    PostgreSQL local de desenvolvimento; nenhum registro foi criado no schema
    público. `/historico` também lista os registros finalizados locais em
    modo somente leitura. Isso não finaliza oficialmente o serviço.
-   Próximo: especificar e implementar correção administrativa com
    justificativa e trilha persistente de auditoria; manter a finalização
    institucional bloqueada até as decisões e autorizações correspondentes.
-   Manter a seção MOP independente e provisória, sem inventar sua
    finalidade.
-   Preservar as regras de viaturas, abastecimentos, decimais,
    `Sem alteração`, validação e edição do rascunho.
-   Não converter automaticamente dados demonstrativos de localStorage
    nem armazenar arquivos de comprovantes.

## Etapa 6 --- Decidir e testar persistência

-   **Concluída para rascunhos e finalização local:** as migrações 0001–0009
    estão aplicadas no PostgreSQL local de desenvolvimento. A migração 0008 separa
    `service_passage_drafts` dos registros completos de `service_passages`.
-   Testes em schema PostgreSQL isolado cobrem criação, recuperação,
    atualização, permissões, vínculos UUID, idempotência e conflitos de
    versão/concorrência. O navegador validou reabertura e gravação de uma
    nova versão com dados fictícios.
-   Permanecem pendentes a finalização oficial, correções administrativas
    com auditoria, armazenamento privado de comprovantes,
    histórico/relatórios institucionais, backup/restauração e autorização
    institucional. Não configurar provedor externo sem decisão do usuário.

**Pronto para esta etapa:** um rascunho fictício pode ser salvo,
recuperado, atualizado e finalizado localmente com autorização no servidor;
isso não equivale a uma passagem oficial.

## Etapa 7 --- Histórico, relatórios e auditoria

-   Implementar histórico, filtros explícitos e PDFs.
-   Implementar correção administrativa com justificativa e trilha de
    auditoria persistente.
-   Testar regras de negócio, permissões, anexos privados e recuperação.

## Etapa 8 --- Avaliação para uso real

-   Revisar segurança, privacidade, acessibilidade, logs, backup e
    restauração.
-   Obter autorização institucional para hospedagem e dados.
-   Só então considerar piloto com dados reais e autorização formal.

## Método de trabalho

Para cada tarefa: explicar objetivo e impacto, indicar arquivos,
implementar somente o escopo combinado, executar os testes pertinentes e
explicar como verificar o resultado. Não instalar dependências nem
configurar serviços externos sem necessidade explicada e aprovação.
