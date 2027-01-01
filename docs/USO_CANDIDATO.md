# API Test Studio — candidato CLI local 0.1.0

Requer Node.js 22 (sem dependências npm de execução); extraia em pasta nova
e privada e confira o manifesto com `sha256sum -c SHA256SUMS` na pasta extraída.
O manifesto comprova integridade, não autoria. O pacote não inclui runtime,
credenciais, arquivos do operador, relatórios nem workflows.
Na geração local, o empacotador lê apenas fontes regulares da lista aprovada,
sem links simbólicos ou hard links, com limite de 2 MiB por fonte. A leitura
confere o descritor e respeita o limite mesmo se o arquivo crescer.
O destino é exclusivo e criado com modo de no máximo 0600 em POSIX.
Em caso de falha de escrita ou flush, a limpeza é feita por melhor esforço: só
remove um destino parcial cuja identidade ainda corresponda à criação. A
checagem e a remoção não são atômicas. Em outros sistemas, controle o acesso
pela pasta. Use uma árvore estável
e diretórios confiáveis: não há snapshot atômico nem garantia contra alterações
concorrentes de conteúdo ou componentes ancestrais.

```sh
node src/collection-cli.js --help
npm run demo
```

O demo cria um servidor descartável em 127.0.0.1 e usa somente duas consultas
fictícias. Para uma coleção própria/autorizada, copie o exemplo para fora do
diretório do programa, adapte URLs e asserções e execute:

```sh
node src/collection-cli.js --file /pasta-privada/colecao.json --validate-only
node src/collection-cli.js --file /pasta-privada/colecao.json --format counts
```

Use `--list-cases` para descobrir os IDs exatos em JSON na ordem da coleção,
sem HTTP, arquivo de saída ou exposição de outros campos. Os IDs podem ser privados.
O modo é exclusivo das opções de execução e de `--validate-only`.

Use `--summarize` para conferir, sem requisições, as contagens dos métodos, códigos esperados, casos com repetição configurada e asserções explícitas. Considera valores herdados e não revela identificadores ou URLs. Não combine com outras opções de execução/listagem/validação.

Antes de executar, `--validate-only` verifica conteúdo e configuração sem
contatar endpoints nem criar relatório. Emite apenas `valid` e `total` ao
validar; erros de entrada retornam código 2 sem detalhes privados. Não
combine essa opção com `--format`, `--output`, `--concurrency` ou `--case-id`.
Para executar apenas um caso, use `--case-id ID` com o identificador exato;
a validação completa é preservada, e o relatório representa só o caso selecionado.
A validação não garante disponibilidade ou sucesso das asserções.

O formato counts retorna apenas total, aprovados, reprovados e sucesso.
O modo detalhado inclui origem/caminho, nomes de casos, tempos e mensagens. A entrada deve ser um arquivo regular, sem link simbólico final. Falhas de acesso ao arquivo ou destino não revelam caminhos privados; o destino precisa estar em diretório existente. Para `--output`, o relatório é gravado em diretório temporário privado e publicado por hard link exclusivo no mesmo sistema de arquivos, sem expor conteúdo parcial no destino. Requer suporte a hard links; uma interrupção abrupta pode deixar o temporário, e a publicação não promete durabilidade após queda de energia. Use diretórios pais confiáveis. A CLI confere os metadados do descritor durante a leitura e revalida a identidade do caminho antes de interpretar JSON; se detectar alteração, recusa a validação ou execução sem HTTP nem relatório. Isso não garante snapshot atômico: finalize as edições antes de executar.
Na verificação individual, somente o tipo MIME válido (sem parâmetros) é
reportado; um tipo de mídia inválido aparece como null. Markdown exibe os
campos como texto literal, sem interpretá-los como links ou HTML em GFM, mas
não oculta o conteúdo visível.
Não coloque dados privados nesses campos, não publique coleções/resultados,
não faça chamadas a sistemas que você não tenha autorização para testar.
As consultas podem alcançar destinos privados ou públicos indicados pelo
operador; não há sandbox de rede. Não é serviço para receber coleções de
terceiros. O modo counts não elimina logs de rede, histórico do shell nem
inferência contextual por contagens.

O código de saída é 0 (tudo aprovado), 1 (falhas de asserção) ou 2 (erro).
Para reverter, conserve a pasta anterior e execute novamente a versão anterior
com os mesmos dados externos/testes; não substitua relatórios existentes.

O repositório não declara licença autoral de distribuição. Este candidato
local não constitui autorização comercial. O runtime Node.js é fornecido
separadamente pelo operador e não faz parte do ZIP.

Informe cada opção apenas uma vez. A CLI de coleção e o verificador individual rejeitam opções repetidas com código 2, antes de ler o arquivo ou executar requisições.

A validação de cabeçalhos rejeita controles proibidos e caracteres fora do
intervalo de bytes HTTP (por exemplo, emojis), tanto na validação offline
quanto na execução, antes de emitir qualquer requisição.

Destinos devem ser strings sem espaços nas extremidades ou controles ASCII literais. Asserções JSON falham quando qualquer objeto da resposta contém chaves duplicadas, inclusive escapes equivalentes; não interpretam a última ocorrência como verdade. Asserções de outros tipos mantêm seu comportamento.
