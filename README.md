# API Test Studio

**Navegação** · [Estado](#estado) · [Como executar](#como-executar) · [Testes](#testes) · [Código e estudo](docs/ENGENHARIA_REVERSA.md)

Ferramenta CLI Node.js 22 para verificar endpoints REST e coleções de testes, sem dependências externas. O verificador individual usa timeout padrão de 5 segundos; os redirecionamentos são desativados.

## Mapa da arquitetura

<!-- mapa-arquitetura: referencia-2026-12-17 -->

A [CLI de coleções](src/collection-cli.js) valida a configuração e verifica os endpoints informados pelo usuário. O [verificador legado](src/cli.js) usa [`src/test-api.js`](src/test-api.js) e compartilha a validação de destino com a CLI de coleção.

```mermaid
flowchart TD
  subgraph MAPA["Fluxo do projeto"]
    A("Coleção JSON<br/>examples/collection.json")
    B("CLI, opções únicas, leitura e seleção verificadas<br/>src/collection-cli.js")
    U("URL e opções<br/>src/cli.js")
    L("Verificação individual<br/>src/test-api.js")
    C("Validação de destino e execução<br/>src/collection.js")
    D("JSON sem chaves duplicadas e verificações de resposta<br/>src/assertions.js")
    E("Relatórios e texto literal<br/>src/report.js")
    F("Terminal ou arquivo solicitado<br/>JSON, Markdown, JUnit ou contagens")
    U -->|"verifica"| L
    L -->|"JSON, MIME validado e código de saída"| F
    L -->|"validação de destino compartilhada"| C
    A -->|"alimenta"| B
    B -->|"valida e executa com"| C
    B -->|"validação, resumo ou listagem offline"| F
    B -->|"rejeita JSON ambíguo"| D
    C -->|"avalia respostas com"| D
    B -->|"envia resultados para"| E
    E -->|"formata para a CLI"| R("Saída CLI: escrita privada e hard link<br/>src/collection-cli.js")
    R -->|"terminal ou arquivo completo"| F
  end
  classDef card fill:#f1f3ff,stroke:#8b80ad,color:#222440
  classDef output fill:#e6f4ea,stroke:#82a993,color:#20362b
  class A,B,C,D,E,U,L,R card
  class F output
  style MAPA fill:#e4e8fb,stroke:#9b8cba,color:#232642
  linkStyle default stroke:#51466e,stroke-width:2px
```

## Estado

**MVP funcional / projeto inicial de portfólio.** Implementa o núcleo descrito abaixo, mas não é produto pronto para produção.

## Como executar

### Primeiro teste: demonstração local

Com Node.js 22+ instalado, execute na raiz do repositório:

```bash
npm run demo
```

O exemplo inicia um servidor fictício em uma porta livre de `127.0.0.1`,
executa a coleção de exemplo pela CLI real e imprime JSON com dois cenários
aprovados (GET /health, HEAD /ready). Não instala dependências, não exige
outro servidor, não envia requisições externas e encerra o servidor ao sair.
A coleção original não é modificada; a cópia temporária é descartada.

### Teste de um endpoint próprio

```bash
node src/cli.js http://127.0.0.1:3000/health 200
node src/cli.js http://127.0.0.1:3000/health 200 --method HEAD --timeout 2000
node src/cli.js http://127.0.0.1:3000/health 200 --max-duration 500
node src/cli.js http://127.0.0.1:3000/health 200 --content-type application/json
```

O método padrão é `GET`. Use `--method HEAD` para conferir o status sem pedir o corpo da resposta. O parâmetro `--timeout` define o tempo máximo em milissegundos, de 1 a 120000. Use `--max-duration` para exigir que o endpoint responda dentro de um limite (em milissegundos, de 1 a 120000). Quando a resposta ultrapassa esse valor, o resultado inclui `durationPassed: false`, `passed: false` e o CLI termina com código 1. Sem a opção, o comportamento anterior é preservado.

No CLI, o status e os dois limites usam somente dígitos decimais (por exemplo, `200` e `5000`).

`--timeout` limita quanto tempo a requisição pode levar antes de ser cancelada; `--max-duration` verifica a duração da resposta concluída. É possível usar ambos.

`--content-type MIME` exige o tipo de mídia HTTP informado, por exemplo `application/json`. A comparação ignora letras maiúsculas/minúsculas e parâmetros como `charset=utf-8`; não lê o corpo da resposta. Quando o cabeçalho está ausente ou não corresponde, a saída inclui `contentTypePassed: false` e o CLI termina com código 1. `actualContentType` contém apenas um tipo MIME válido de até 128 caracteres, normalizado, sem verificar parâmetros (parte anterior ao primeiro ponto e vírgula); cabeçalhos ausentes ou com tipo de mídia inválido retornam `null` em vez de copiar dados desconhecidos. Sem a opção, a saída permanece compatível com a versão anterior.

## Testes

```bash
npm test
```

O GitHub Actions executa os testes automaticamente em pushes e pull requests.

## Segurança e limitações

O usuário escolhe a URL; não execute sobre sistemas sem autorização. O MVP inclui verificações individuais e coleções limitadas a GET/HEAD; não possui interface web nem oferece cobertura completa de testes de APIs.

## Evolução planejada

Evoluir para assertions de esquema e, se houver necessidade, uma interface web. Coleções JSON e execução concorrente limitada já estão implementadas.

---
Projeto de Engenharia de Software mantido na conta [juniordev830](https://github.com/juniordev830).

## Guia para contribuir

Veja o [roteiro de testes e manutenção](docs/GUIA_DE_VALIDACAO.md) para validar mudanças com comandos e cenários específicos deste projeto.

## Coleções de testes HTTP

O verificador original de um endpoint continua disponível. O novo runner permite
executar **até 100 cenários** por coleção JSON, com **1 a 8 workers**, tentativas
limitadas (0–3 retries) e relatórios JSON, Markdown, JUnit ou contagens XML.

Execute sua API local e depois:

```bash
node src/collection-cli.js --file examples/collection.json --validate-only
node src/collection-cli.js --file examples/collection.json --list-cases
node src/collection-cli.js --file examples/collection.json --summarize
node src/collection-cli.js --file examples/collection.json
node src/collection-cli.js --file examples/collection.json --concurrency 4 --format markdown
node src/collection-cli.js --file examples/collection.json --format junit --output junit.xml
node src/collection-cli.js --file examples/collection.json --format counts
node src/collection-cli.js --file examples/collection.json --case-id health --format counts
npm test
```

A opção `--validate-only` valida o arquivo e a configuração completa sem emitir
requisições HTTP, gerar arquivos ou expor nomes e URLs. Retorna JSON com
`valid: true` e `total` (código 0), ou erro genérico com código 2; não aceita
`--format`, `--output`, `--concurrency` ou `--case-id`. Não verifica disponibilidade dos
endpoints nem comprova que as asserções passarão durante a execução.

Para descobrir os IDs exatos antes de selecionar um caso, use `--list-cases`.
Esse modo valida a coleção inteira sem HTTP nem arquivos e retorna apenas JSON
com `total` e `ids` na ordem original; não mostra URLs, nome da coleção, cabeçalhos
ou asserções. IDs podem ser sensíveis e não devem ser publicados. Caracteres de
controle aparecem escapados no JSON. Não combine com `--validate-only`,
`--format`, `--output`, `--concurrency` ou `--case-id`. Entrada inválida retorna 2
sem listagem parcial.

O modo `--summarize` valida a coleção completa e apresenta somente contagens: total de casos, métodos GET/HEAD, códigos HTTP esperados, casos com novas tentativas configuradas e número de asserções explícitas. Considera os valores padrão e as substituições de cada caso. Não envia HTTP, não altera o arquivo nem revela IDs, URLs, cabeçalhos ou valores das asserções. É exclusivo das opções de validação/listagem/execução. Contagens descrevem a configuração, não resultados dos testes.

O exemplo assume endpoints locais em 127.0.0.1:3000; ajuste para sua aplicação.
Use `--case-id ID` para repetir apenas um caso (ID exato, diferencia maiúsculas e minúsculas), sem executar os demais. A coleção inteira continua sendo validada antes de qualquer requisição, inclusive os casos não selecionados. O relatório contabiliza apenas o caso executado; ID vazio ou desconhecido retorna código 2 sem chamadas HTTP.

Informe `--concurrency` em dígitos decimais, de 1 a 8; expoentes, hexadecimal e espaços são rejeitados. Um `--output` explicitamente vazio também é erro, em vez de redirecionar o relatório ao terminal.
O runner não inicia servidores nem faz chamadas remotas durante os testes automatizados.
Saída: código 0 para sucesso, 1 para falhas de assertions e 2 para entrada inválida.
`--output` cria um arquivo novo e nunca substitui arquivos existentes. Se o
destino já existir (inclusive links para a entrada) ou seu diretório pai não existir, a CLI retorna 2 antes de
fazer requisições. O relatório completo é gravado em diretório temporário
privado no mesmo diretório pai e publicado por hard link exclusivo, sem expor
um arquivo parcial no destino se a gravação falhar. Requer um sistema de
arquivos que suporte hard links; use uma pasta local confiável. Uma interrupção
abrupta pode deixar temporários e não há garantia de durabilidade após queda de energia. A publicação
exclusiva final continua protegendo contra concorrência: se outra execução criar o destino durante as consultas, o relatório
não será sobrescrito, mas essas consultas já poderão ter ocorrido. Use nomes
diferentes para conservar o histórico de execuções.

### Estrutura da coleção

- `name`: nome da coleção.
- `defaults`: método GET/HEAD, timeoutMs (1–120000), expectedStatus (100–599),
  retries (0–3), retryDelayMs (0–5000) e headers opcionais.
- `cases`: lista de objetos com `id` único, `url` HTTP(S), overrides dos
  defaults e até 30 `assertions` por cenário.

Matchers suportados:

| kind | Campos | Exemplo |
| --- | --- | --- |
| status | equals | `{"kind":"status","equals":200}` |
| header | name, equals/contains/exists | `{"kind":"header","name":"content-type","contains":"json"}` |
| text | equals/contains | `{"kind":"text","contains":"ready"}` |
| json | path, equals/exists/type | `{"kind":"json","path":"/data/0/id","type":"number"}` |
| duration | maxMs | `{"kind":"duration","maxMs":500}` |
| size | minBytes/maxBytes | `{"kind":"size","maxBytes":4096}` |

JSON pointers seguem RFC 6901, incluindo escapes `~0` e `~1`.
Cada cenário compara também o status esperado, mesmo sem assertions explícitas.
O matcher `duration` mede cada tentativa até terminar a leitura do corpo
(em HEAD, apenas até receber os cabeçalhos). A duração total do cenário inclui
as esperas entre tentativas; essas esperas não entram na duração de cada tentativa.
Use `--format counts` para gerar somente JSON agregado com `total`, `passed`,
`failed` e `success`, sem nome, ID, URL, caminho, mensagens de falha ou
aferições temporais. Após interpretar as opções, erros operacionais nesse
modo e a confirmação de gravação não expõem caminhos. Relatórios novos são
criados com modo 0600 em POSIX; no Windows, proteja a pasta com ACLs. Os
argumentos do shell, histórico, rede e logs do servidor continuam fora desse
controle; contagens pequenas podem revelar informação contextual.

Os relatórios detalhados contêm status, duração, tentativas e falhas, mas não armazenam o
corpo de resposta ou valores brutos de cabeçalhos potencialmente sensíveis. A CLI individual pode mostrar um tipo MIME válido, que não é anonimizado. A URL
reportada, também na CLI individual, conserva origem e caminho, mas omite
toda a query string; o pedido HTTP usa a URL original. Assim, relatórios não
expõem parâmetros de consulta (inclusive nomes e tokens). Não inclua segredos
em caminhos, nomes de coleção, IDs ou nomes de assertions: esses campos
continuam úteis para diagnóstico e não são anonimizados.

### Limites e segurança

- Somente GET/HEAD e HTTP(S), sem seguir redirecionamentos.
- URL sem credenciais embutidas ou fragmentos; cabeçalhos de transporte restritos.
- Nomes de cabeçalhos são normalizados para minúsculas: o valor do cenário
  substitui o padrão mesmo com capitalização diferente (`Accept`/`accept`).
  Duplicatas no mesmo objeto são rejeitadas; o limite de 20 cabeçalhos vale
  também após combinar os padrões e o cenário. Valores de cabeçalhos aceitam
  HTAB, espaço, ASCII visível e bytes 0x80–0xFF; controles proibidos e
  caracteres fora desse intervalo (como emojis) são rejeitados em toda a
  coleção, inclusive no modo offline, antes de iniciar qualquer requisição.
- Até 1 MiB de corpo por resposta, interrompendo leitura ao atingir o limite.
- Arquivo JSON regular em UTF-8 até 128 KiB, com campos desconhecidos e
  chaves repetidas rejeitados antes de executar qualquer requisição. Mensagens
  de validação não reproduzem chaves desconhecidas ou IDs duplicados. Links simbólicos finais e arquivos especiais (como FIFOs) são recusados; o descritor deve corresponder ao arquivo inspecionado. Em POSIX, as flags disponíveis evitam seguir um link final ou bloquear em uma FIFO trocada durante a abertura. Falhas de acesso ou gravação não exibem caminhos privados em nenhum formato; o modo detalhado ainda informa o destino ao concluir. Use diretórios pais confiáveis.
  A leitura é limitada antes de interpretar o JSON, inclusive se o arquivo
  crescer durante a operação. Antes de interpretar os bytes, a CLI compara os
  metadados do descritor antes/depois da leitura, verifica seu tamanho e
  confirma que o caminho ainda identifica o mesmo arquivo regular. Alterações
  detectadas são recusadas sem iniciar requisições ou criar relatório, inclusive
  no modo offline. Não é um snapshot atômico: mantenha o arquivo estável e use
  diretórios confiáveis. UTF-8 inválido é rejeitado sem substituir caracteres.
- O runner **não isola destinos de rede**: não execute coleções não confiáveis,
  nem aponte para serviços sem autorização; URLs de rede interna são permitidas
  intencionalmente para testes locais.
- Repetições são limitadas, com execução apenas de métodos idempotentes.
- JUnit escapa XML e remove caracteres proibidos pelo XML 1.0, preservando
  Unicode válido (incluindo emojis). Markdown codifica pontuação de campos
  textuais como entidades literais e normaliza espaços de controle, impedindo
  que nomes e mensagens sejam interpretados como links, HTML ou colunas extras
  por renderizadores compatíveis com CommonMark/GFM. O relatório ainda contém
  o texto original visível; não é anonimização.

### Organização

`src/test-api.js` e `src/cli.js` preservam o verificador legado.
`src/assertions.js` valida e avalia verificações de resposta.
`src/collection.js` valida coleções, limita recursos e agenda workers.
`src/report.js` gera formatos para pipelines.
`src/collection-cli.js` oferece execução e exportação por terminal.
`tests/` inclui testes de unidade e integração HTTP local.

Os JSON Pointers em assertions são limitados a 1.024 caracteres e 64 segmentos para conter o custo de análise em documentos malformados. As comparações de `size` aceitam somente números inteiros de bytes, entre 0 e 1.048.576.

## Código e roteiro de estudo

Qual é a diferença entre falha de transporte, falha de asserção e erro de configuração? O [guia de engenharia reversa](docs/ENGENHARIA_REVERSA.md) reúne o mapa dos módulos e uma pergunta técnica baseada no projeto.

## Candidato CLI local 0.1.0

Sem dependências npm de execução. Crie dois candidatos em destinos novos
para verificar a reprodução, sem rede, instalação ou publicação:

```sh
mkdir -p build
python3 scripts/package_cli.py build/api-test-studio-0.1.0.zip
python3 tests/test_package.py -v
```

A receita inclui somente módulos CLI, manifesto, exemplo sintético conferido por hash e
[guia de instalação/uso/reversão](docs/USO_CANDIDATO.md).
O empacotador exige fontes regulares sem aliases, limita cada leitura a
2 MiB e cria o arquivo exclusivamente com modo de no máximo 0600 em POSIX.
Em falha de geração ou flush, tenta remover apenas o arquivo parcial ainda
identificado como o que criou, preservando substituições detectáveis e o erro
da gravação. A checagem e remoção não são atômicas; use uma árvore estável em
diretórios confiáveis. A validação também não é um snapshot atômico.
O teste extrai em pasta nova, verifica todos os hashes e executa o demo
HTTP real de loopback. Não inclui dados do operador, runtime Node.js nem
relatórios. O repositório não declara licença autoral; direitos de
distribuição comercial permanecem pendentes.

Medição local em Linux x86-64, Node.js 24.24.0, servidor HTTP descartável
em loopback e concorrência 4. Duas execuções de aquecimento, 10 amostras
por tamanho, incluindo consultas, asserções e geração de contagens.

| Casos | Mediana (ms) | Máximo (ms) |
| ---: | ---: | ---: |
| 10 | 4,94 | 6,83 |
| 50 | 21,19 | 40,66 |
| 100 | 25,98 | 75,28 |

Execute `node scripts/benchmark-local.mjs`. Não mede serviços remotos,
carga concorrente de múltiplos operadores nem garante SLA.

As duas CLIs recusam opções repetidas (inclusive misturando `--opcao valor` e `--opcao=valor`) antes de consultar arquivos ou endpoints. O código 2 sinaliza a entrada ambígua sem expor nomes ou valores de argumentos.

### Validação de destinos e JSON de resposta

As duas CLIs exigem URLs textuais, sem espaços nas extremidades nem controles ASCII literais (inclusive tabulações e quebras de linha), evitando a coerção silenciosa do parser. Caracteres percentualmente codificados continuam aceitos. A validação não substitui autorização ou isolamento de rede. As asserções JSON recusam objetos com chaves duplicadas, mesmo com escapes equivalentes ou em objetos aninhados. Respostas JSON ambíguas não passam nas asserções JSON; os demais tipos de verificação permanecem inalterados. A coleção também recusa duplicatas antes de executar.
