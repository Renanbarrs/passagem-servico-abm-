# Portal ABM

## Objetivo

Portal interno demonstrativo da Academia Bombeiro Militar (ABM), com
módulos de Passagem de Serviço, QIS, Escalas de Serviço e Avisos e
Determinações em diferentes níveis de implementação. Nenhum módulo local
é um sistema institucional de produção.

## Veredito e maturidade

**Estágio:** protótipo funcional para desenvolvimento local, com
persistência parcial de rascunhos. Não é um MVP institucional nem está
pronto para uso com dados reais.

Como orientação (não uma métrica de linhas de código), estimo cerca de
**40% do escopo funcional do Portal completo**:

| Frente | Situação aproximada |
|---|---|
| Navegação, autenticação local e cadastro central | ~70% |
| Passagem de Serviço | ~50% — formulário, rascunhos, histórico pesquisável e finalização persistente local; sem finalização oficial, correções auditadas ou relatórios |
| Escalas | ~60% — motor integrado experimentalmente; sem publicação nem K/B oficial |
| QIS | ~30% — edição e versões demonstrativas no navegador |
| Avisos e Determinações | ~30% — mural demonstrativo no navegador |
| Histórico oficial, relatórios e correções auditadas | ~5% |

**Prontidão institucional/produção: abaixo de 10%.** Ainda faltam
identidade institucional, autorização aprovada, finalização oficial,
armazenamento privado de arquivos, backup/recuperação, relatórios e
infraestrutura autorizada. Os percentuais são estimativas de completude
funcional e não substituem uma decisão formal de escopo.

## Estado atual do projeto

O projeto Next.js contém uma página inicial de portal e um shell
compartilhado com navegação responsiva. A página QIS permite, em modo de
demonstração, editar uma grade semanal em tabela, salvar rascunhos,
consultar versões locais e simular a publicação. O modelo apresenta
linhas de horário compartilhadas pelos dias úteis, células com campos
editáveis e uma faixa extra que pode ser inserida. Os dados fictícios
ficam no `localStorage` deste navegador e não são compartilhados entre
usuários. O Portal tem autenticação local de desenvolvimento, mas isso
não transforma o QIS ou sua publicação demonstrativa em funções oficiais.
O nome de PDF informado para testar publicação é apenas texto; nenhum
arquivo é enviado ou validado.

Ao criar ou editar o QIS, o período é mantido como semana completa de
segunda a sexta: a semana atual é sugerida em um calendário mensal, onde
os dias úteis da semana selecionada ficam destacados. Tema, uniforme,
local e frente/responsável oferecem sugestões genéricas, sem bloquear
texto livre; observações também permanecem livres. As opções de consulta
dos QIS publicados identificam o intervalo completo de cada semana. A
demonstração impede criar outro registro para um período já ocupado e
oferece abrir o QIS existente ou escolher outra semana; revisões do
mesmo registro continuam permitidas.

A rota `Nova passagem` mantém as etapas `Dados gerais`, `Viaturas`,
`Abastecimentos` e `Alterações`. As regras de avanço/conferência são
validadas no navegador e a API também valida a estrutura do rascunho. A
etapa Alterações aceita ocorrências nas categorias padrão ou a
confirmação exclusiva `O serviço transcorreu sem alterações`. Providências
por Frota, Patrimônio e Pessoal também podem ser registradas. O botão
**Salvar rascunho** persiste o estado parcial das cinco etapas no PostgreSQL
local; a lista permite reabrir e continuar um rascunho. A conferência
revalida no navegador e no servidor os dados gerais, viaturas,
abastecimentos, ocorrências e providências. O proprietário pode finalizar
o próprio rascunho após confirmação explícita; o perfil `administrator`
também pode finalizar rascunhos ainda abertos de outras contas. Uma transação
cria o registro completo em `service_passages` e tabelas relacionadas,
registra autor/data e marca o rascunho como finalizado. A operação é
idempotente e a edição comum fica bloqueada, inclusive após recarregar a
página. Este estado existe somente no desenvolvimento local; não é
finalização, publicação ou autoridade institucional. `user` consulta tudo e
edita/finaliza somente rascunhos próprios; `administrator` pode editar
qualquer rascunho ainda aberto. Registros finalizados são somente leitura
para todos. Correções administrativas auditadas ainda não estão disponíveis.
Os dados legados de `localStorage` não são convertidos e comprovantes não
são enviados nem armazenados.

A rota `/historico` pesquisa rascunhos e registros finalizados locais
permitidos para a conta por texto (data, responsável, identificador e
versão, identificada por `v2` ou `versão 2`) e pelo intervalo da data
inicial do serviço. Ela lista até 100 itens recentes de cada tipo. Rascunhos
podem ser reabertos para edição; finalizados abrem somente para consulta.
Esse histórico continua local e não é um histórico oficial de serviços.

A Etapa 17B foi validada no navegador com administrador e duas contas
fictícias, usando um schema temporário. A autorização entre contas, a
reabertura, a persistência após recarga e o limite de 100 registros foram
confirmados; os dados públicos do PostgreSQL permaneceram inalterados.
Consulte `docs/ESTADO_ATUAL_E_CONTINUIDADE.md` para o relatório detalhado.

A Etapa 18 acrescenta finalização persistente somente no desenvolvimento
local: o proprietário finaliza o próprio rascunho após validação do servidor,
o registro completo é criado em transação e a edição comum fica bloqueada
após recarga. Isso não finaliza oficialmente o serviço; correções
administrativas auditadas ainda estão pendentes. A migração 0009 foi
aplicada ao PostgreSQL local de desenvolvimento; não foram inseridos
registros no schema público.

A rota `Escalas de Serviço` oferece calendário mensal, consulta por data e
cadastro manual demonstrativo de Oficial de Dia, Auxiliar de Dia,
Condutor e observações. As designações ficam no `localStorage` deste
navegador; como não têm proprietário confiável, somente Administrador pode
alterá-las nesta interface. O bloqueio local não substitui autorização de
servidor. A antiga alternância demonstrativa de perfil foi removida.
Auxiliar e Condutor não podem ter o mesmo UUID na designação manual. A
data inicial da Nova Passagem consulta a designação local e preenche
sugestões editáveis quando houver registro.

O motor em `escala-engine/` usa Python e OR-Tools CP-SAT para calcular
prévias globais de Auxiliar e Condutor em cinco fases lexicográficas.
O Portal possui integração experimental local com a PoC de equidade e
esse motor: consulta militares fictícios no PostgreSQL, inicia uma tarefa
em memória e apresenta resultados válidos no calendário. O Oficial de Dia
continua manual. A geração exige histórico vazio. Nenhuma escala é
publicada ou persistida automaticamente; um resultado só é guardado após
ação explícita como rascunho fictício. Nem a geração nem o salvamento
atualizam o histórico oficial de serviços. A recuperação usa o relatório
validado da tarefa, sem executar novamente o motor. Rascunhos podem ser
encaminhados para revisão local, marcados como aguardando aprovação ou
arquivados. Um Administrador do Portal também pode aprovar ou rejeitar uma
simulação em registro separado; isso não publica a escala nem altera seu
status matemático, K/B ou o histórico oficial.

Na página `/escalas`, o laboratório separado de continuidade simula três
dezenas com uma turma inteiramente fictícia. O encerramento de cada período
ocorre somente em memória; créditos, execuções e expectativas são
transportados para a geração seguinte sem alterar K/B oficial. O relatório
completo pode ser salvo explicitamente como rascunho experimental no
PostgreSQL, sem publicar escalas. Um resultado provisório do motor continua
identificado como provisório, e uma fase L2 não certificada interrompe a
sequência.

Resultados bloqueados preservam seus diagnósticos, mas não fornecem
designações ao calendário. Falhas temporárias de acompanhamento permitem
novas tentativas automáticas e retomada manual da mesma tarefa.

O motor tem suíte Python própria e deve usar Python >=3.10 e <3.15 em
ambiente virtual separado. Em 10/12/2026, lint, TypeScript, 53 testes de
domínio, 4 testes de integração PostgreSQL, build com Next.js 16.5.1 e
`npm audit` passaram. Em Python 3.14.10 passaram 50 testes do motor, 67 da
PoC e 27 do adaptador; um teste do adaptador reportou aviso numérico do
CVXPY. Consulte `docs/ESTADO_ATUAL_E_CONTINUIDADE.md` para detalhes,
limitações e próximos passos.

O mural `/avisos` permite criar, editar, excluir e fixar publicações
fictícias dos tipos Aviso e Determinação, além de pesquisar e filtrar os
registros locais. Como os registros locais não têm proprietário confiável,
somente Administrador pode alterá-los nesta interface; Usuário consulta.
O anexo é apenas selecionado localmente para demonstrar o formulário; o
arquivo não é enviado ou guardado. O mural continua demonstrativo, sem
autorização de servidor nem publicação institucional.

Os campos que identificam um militar consultam o cadastro central no
PostgreSQL local, com filtros de categoria, habilitação e, em Escalas,
disponibilidade. O responsável pelo QIS e o autor das publicações também
devem ser selecionados desse cadastro. As escolhas guardam UUIDs e
snapshots; registros locais antigos continuam legíveis sem associação
automática por nome. Use somente participantes fictícios.

Os documentos históricos citam os protótipos HTML `v0.8` e `v0.6` como
referências visual e funcional, mas esses arquivos não estão presentes
neste checkout. QIS, Avisos e
designações manuais de Escalas continuam no armazenamento local do
navegador. A Passagem persiste rascunhos e registros finalizados somente no
ambiente local; Escalas persiste rascunhos e decisões experimentais. Nada
disso equivale a publicação ou registro institucional. Better Auth e
PostgreSQL estão configurados apenas para desenvolvimento; os perfis
técnicos atuais são `administrator` e `user`. A migração 0010 mapeia os
nomes históricos `portal_admin`, `scale_manager` e `viewer`; ela ainda não
foi aplicada ao banco local. Esses perfis não são os perfis institucionais
previstos. O Histórico da Passagem lista rascunhos e
passagens finalizadas somente no ambiente local; o histórico oficial de
serviços finalizados ainda não existe.

As migrações `0001`–`0009` foram aplicadas ao PostgreSQL local
`portal_abm_dev`. A migração 0009 acrescenta finalização relacional somente
local. A migração `0010_phase2_integrity_permissions.sql` foi criada e
validada em banco/schema descartável; não foi aplicada ao PostgreSQL local.
Os testes de integração também aplicam as migrações em schemas temporários
fictícios.
A migração 0008 guarda rascunhos parciais em
`service_passage_drafts`, separado das tabelas de passagens completas; o
schema público continua sem passagens, rascunhos de Passagem, contas ou
sessões. A autenticação, os dados e as permissões não estão aprovados para
produção.

Ambiente verificado em 10/12/2026: Windows PowerShell, Node.js
`v24.22.1`, npm `11.19.1`, Git `2.56.0.windows.2` e Docker Desktop.
O Portal foi atualizado para Next.js `16.5.1` e `eslint-config-next`
`16.5.1` após o build do `16.4.2` identificar uma vulnerabilidade. Também
foram atualizadas dependências transitivas de desenvolvimento com
`npm audit fix` sem `--force`. `npm ci`, `npm audit`, lint, TypeScript,
testes de domínio, testes de integração PostgreSQL e build passaram no
checkout principal. A auditoria completa reportou zero vulnerabilidades.
Não use `npm audit fix --force`.

Consulte `docs/ESTADO_ATUAL_E_CONTINUIDADE.md` antes de continuar em outro
computador; ele é a fonte de verdade para estado, limitações e próximos
passos. Os documentos das Etapas 8–10 e o prompt inicial são registros
históricos, não descrições do estado atual.

## Protótipos citados em documentos históricos

Os arquivos `Portal_ABM_Prototipo_v08.html` e
`Passagem_de_Servico_ABM_Prototipo_v06.html` são mencionados como referências
em documentação anterior, mas não estão versionados nem disponíveis na
árvore atual. Não podem ser inspecionados nesta cópia; use o código atual e
a especificação como fontes verificáveis. Para uma comparação visual será
necessário fornecer os protótipos.

A regra de negócio aprovada prevê que qualquer usuário possa publicar
Avisos e Determinações no sistema institucional futuro. O mural atual é
local e não implementa publicação oficial nem autorização institucional.

## Tecnologias

### Já presentes no scaffold

-   Next.js com App Router.
-   React.
-   TypeScript.
-   Tailwind CSS.
-   ESLint.

### Arquitetura local e evolução futura

-   PostgreSQL local para cadastro, rascunhos experimentais e contas de
    desenvolvimento.
-   Better Auth para hash de senhas, sessões de banco, limitação de
    tentativas e logout; o cadastro público está desativado.
-   Supabase como opção para PostgreSQL, autenticação e armazenamento
    privado de comprovantes.
-   Hospedagem futura, possivelmente na Vercel, somente depois de
    validação técnica e autorização institucional.
-   Validação de dados no servidor e controle de acesso no banco.
-   PDFs consistentes, mantendo os relatórios individuais e por período.

PostgreSQL e Better Auth estão configurados somente para desenvolvimento
local. Supabase, hospedagem institucional, identidade institucional,
armazenamento de arquivos e políticas de produção não foram aprovados.
Não exponha o Portal publicamente nem trate os perfis provisórios como
delegações de autoridade.

## Como executar localmente

No terminal do VS Code, siga o procedimento de PostgreSQL, segredo local
e criação da primeira conta em
[`passagem-servico-abm/README.md`](./passagem-servico-abm/README.md).
Depois, dentro da pasta `passagem-servico-abm`, inicie:

``` powershell
npm.cmd run dev
```

Abra `http://localhost:3000`. Para encerrar o servidor, use `Ctrl+C` no
terminal.

A pasta da aplicação Next.js é `passagem-servico-abm`.

## Documentos do projeto

-   `.github/copilot-instructions.md`: regras para o Copilot trabalhar
    neste projeto.
-   `docs/ESPECIFICACAO_FUNCIONAL.md`: requisitos e comportamentos
    aprovados no protótipo.
-   `docs/MODELO_DE_DADOS_E_SEGURANCA.md`: proposta inicial de banco de
    dados, permissões e proteção dos dados.
-   `docs/PLANO_DE_IMPLEMENTACAO.md`: etapas sugeridas para desenvolver
    e validar o sistema.
-   `docs/ESTADO_ATUAL_E_CONTINUIDADE.md`: situação consolidada,
    decisões, limitações e guia de continuidade entre computadores.
-   `docs/ETAPA_8_HISTORICO_ESCALAS.md`,
    `docs/ETAPA_9_HISTORICO_CONTINUO.md` e
    `docs/ETAPA_10_CADASTRO_CENTRAL.md`: registros históricos das etapas.
-   `docs/PROMPT_INICIAL_PARA_COPILOT.md`: prompt histórico do início do
    projeto; use as instruções atuais e o documento de continuidade.
-   `escala-engine/README.md` e
    `escala-engine/integration/README.md`: contrato e execução local do
    motor experimental e seu adaptador.

## Regra de segurança

Até que a arquitetura, as permissões, os backups e o armazenamento sejam
testados e autorizados pela unidade, trabalhe apenas com dados
fictícios. Não copie para serviços externos planilhas, comprovantes ou
registros reais sem revisar as regras de privacidade e obter a
autorização necessária.
