# Engenharia reversa e estudo — API Test Studio

## Objetivo e fluxo

CLI de verificações HTTP e relatórios para endpoints próprios. A CLI lê a coleção com limite de bytes, confere metadados do descritor e identidade do caminho, valida o contrato, executa as verificações autorizadas e serializa o resultado. A verificação individual normaliza apenas tipos MIME válidos, e o Markdown representa campos textuais como texto literal. Leia collection.js, test-api.js, assertions.js e report.js.

**Tecnologias identificadas** · JavaScript, Node.js.

**Revisão de referência** · `3a305b9d10de`.

## Mapa do código

| Caminho | Papel de leitura | Símbolos selecionados |
| --- | --- | --- |
| [src/assertions.js](../src/assertions.js) | Implementação | `isRecord`, `jsonType`, `parsePointer`, `lookupPointer`, `requireNumber`, `requireText`, `requireAllowedKeys`, `validateAssertion`, `validateAssertions` |
| [src/cli.js](../src/cli.js) | Ponto de leitura para entrada ou composição | — |
| [src/collection-cli.js](../src/collection-cli.js) | Implementação | `parseOptions`, `loadCollection`, `unchangedDuringRead`, `runCli` |
| [src/collection.js](../src/collection.js) | Implementação | `objectKeys`, `integer`, `label`, `validateTarget`, `validateHeaders`, `validateSettings`, `validateCollection`, `readBody`, `errorDescription` |
| [src/report.js](../src/report.js) | Implementação | `xmlEscape`, `markdownEscape`, `validateRunResult`, `summary`, `toJson`, `toMarkdown`, `toJUnit`, `formatReport` |
| [src/test-api.js](../src/test-api.js) | Implementação | `checkEndpoint`, `response.body` |

## Configuração e referências

Ambiente e dependências: [package.json](../package.json).

Referências existentes: [docs/GUIA_DE_VALIDACAO.md](GUIA_DE_VALIDACAO.md).

## Roteiro de estudo e desenvolvimento

1. Comece pelo fluxo descrito acima e localize seus pontos de entrada no mapa. Acompanhe uma entrada válida até a transformação ou a resposta.
2. Abra um teste relacionado ao fluxo e descreva qual regra ele protege. Compare o tratamento esperado para entradas válidas, inválidas e nos limites.
3. Ao adicionar uma regra, determine qual módulo controla o dado e cubra o caso nesse nível. Em seguida, confira o efeito no comando, na API ou na interface de entrada.

**Pergunta de entrevista**

Qual é a diferença entre falha de transporte, falha de asserção e erro de configuração?

## Testes versionados

Arquivos para começar a leitura dos cenários de teste: [tests/assertions.test.js](../tests/assertions.test.js), [tests/collection-cli.test.js](../tests/collection-cli.test.js), [tests/collection.test.js](../tests/collection.test.js), [tests/content-type.test.js](../tests/content-type.test.js), [tests/duration.test.js](../tests/duration.test.js), [tests/options.test.js](../tests/options.test.js), [tests/report.test.js](../tests/report.test.js).

Os comandos e versões de runtime usados no CI ficam em [.github/workflows/ci.yml](../.github/workflows/ci.yml).

[Voltar ao README](../README.md).
