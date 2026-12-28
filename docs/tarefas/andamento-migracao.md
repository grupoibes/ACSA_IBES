# Andamento da migração ACSA

## Passo 1 · Etapa A

- Branch: `codex/piloto-historico-acsa`. Os commits deste PR registram o código. O deploy automático está desabilitado para esta branch.
- Estrutura aditiva: `supabase/migrations/20261228000001_historico_acsa.sql`. Reversão: `db/reversao/20261228000001_historico_acsa.sql`, testada em banco local. Em produção, a reversão elimina os novos registros históricos, portanto exige backup, decisão do IBES e janela exclusiva.
- O leitor de extração é somente leitura. A execução direta imprime apenas códigos, IDs e contagens. O importador recebe o lote em memória e restringe o modo de escrita desta etapa ao Postgres local fictício. Nunca redirecione o lote normalizado a um arquivo do repositório.
- `--dry-run` executa a conciliação no esquema de desenvolvimento dentro de transação somente leitura. `--aplicar-dev` registra um projeto por transação e usa trava consultiva. Os objetos de relatório são verificados antes da carga do banco e não são sobrescritos. Em caso de interrupção entre a transferência e a transação, a próxima execução verifica e reaproveita o objeto sem registro.
- Os registros históricos têm visualização por projeto, ciclo e padrão. Os relatórios são downloads sob sessão e autorização. HTML de relatório é entregue como anexo. Os registros de áreas de melhoria históricos não disparam o fluxo operacional.
- `2017/001`, `2025/004`, `2025/005_R1`: inventário e simulação conferidos por código, com leitura em produção. Nenhum deles foi carregado na Etapa A.
- O perfil de criação das divergências não é inferido a partir de e-mail ou nome. Os objetos excedentes, os documentos sem ID e a avaliação sem ciclo de origem ficam fora do importador.
- PENDENTE IBES: decidir como começar o trabalho no fluxo novo. Opções: abrir novo ciclo operacional com avaliações em branco e histórico consultável, ou oferecer seleção manual dos documentos históricos já autorizados e registrar novas evidências como enviadas, sujeitas ao fluxo normal de conferência e chancela. Nenhuma opção marca cumprimento automaticamente.

## Etapa B · aguarda novo ok

1. Confirmar alvo de produção, exclusividade da janela e backup manual verificável em arquivo externo. O PITR estava desligado no diagnóstico e o backup do banco não contém os objetos do Storage.
2. Aprovar a migração e a simulação, confirmar o caminho dos relatórios e preparar o executor de produção com aprovação explícita e credenciais restritas. A CLI desta branch aceita apenas desenvolvimento local.
3. Validar ausência de colisões nas chaves globais, aplicar o SQL aditivo e disponibilizar as telas na ordem aprovada para que as consultas só sejam ativadas após o esquema.
4. Transferir exclusivamente os relatórios válidos que faltam nos três projetos, conferir hash e tamanho, e carregar cada projeto separadamente. O certificado indisponível não é enviado.
5. Rodar novamente cada projeto com resultado zero de inserções, alterações e envios. Validar acesso, ciclos e anexos no piloto e aguardar aceite antes de qualquer ampliação.

Estimativa inicial para a janela: 45 a 75 minutos, condicionada ao tempo do backup e da verificação de acesso.
