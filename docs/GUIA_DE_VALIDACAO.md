# Guia de validação — API Test Studio

## Estado e abrangência

CLI Node.js 22 sem dependências externas. O comando original verifica um
endpoint HTTP(S); a CLI de coleções executa até 100 cenários, com até 8
workers, verificações de status, cabeçalho, JSON, texto, duração e tamanho,
e exporta JSON, Markdown e JUnit. Não é um test runner de carga nem um
serviço hospedado.

## Fontes para revisão

- [src/cli.js](../src/cli.js) e [src/test-api.js](../src/test-api.js): comando original.
- [src/collection-cli.js](../src/collection-cli.js): argumentos, leitura limitada com conferência de alterações e saída exclusiva.
- [src/collection.js](../src/collection.js) e [src/assertions.js](../src/assertions.js): execução e contrato.
- [src/report.js](../src/report.js): formatos e validação das contagens.
- [examples/demo.mjs](../examples/demo.mjs): demonstração descartável em loopback.
- [tests/](../tests): cenários de regressão e integração HTTP local.

## Comandos de verificação

```bash
npm run demo
npm test
```

A demonstração usa somente o servidor fictício que ela inicia e dois endpoints
locais; encerra o servidor e remove a coleção temporária após a execução.
Seu relatório deve ter total 2, duas verificações aprovadas e zero falhas.
Para testar outro endpoint, use apenas um serviço próprio e autorizado:
`node src/cli.js http://127.0.0.1:3000/health 200`.

## Matriz de regressão

| Área | O que verificar |
| --- | --- |
| Entrada | URL inválida, opções decimais, UTF-8, 128 KiB, arquivos regulares e detecção de alteração durante a leitura |
| Transporte | GET/HEAD, timeout, redirecionamento desativado, conexão recusada |
| Coleção | Limites de concorrência, tentativas, corpo de resposta e assertions |
| Relatórios | JSON, Markdown (campos de texto literal), JUnit, registros de falhas e saída sem sobrescrita |
| Privacidade | Não emitir corpo nem cabeçalhos sensíveis; saída existente ou pai ausente não dispara requisições; entrada simbólica recusada e falhas de arquivo sem caminhos privados |

## Próximos limites

Relatórios estruturados já existem. Interface web e validação completa de
JSON Schema são possíveis evoluções. Uma eventual execução hospedada exigiria
política de destinos, isolamento de rede e autorização: o CLI local não
fornece esses controles. Nunca execute coleções não confiáveis.

## Critérios de contribuição

- [ ] Alteração atende comportamento verificável.
- [ ] Evidência de teste ou procedimento reproduzível.
- [ ] Nenhuma credencial ou dado pessoal versionado.
- [ ] PR identifica o que mudou, resultados reais e pendências.

Para proteger relatórios, use somente dados fictícios nos testes. O teste de
Content-Type em loopback verifica que um cabeçalho malformado não aparece
no JSON individual; tipos MIME válidos continuam normalizados sem parâmetros.
O teste Markdown verifica que os dados são representados como texto literal
(aspas, links, tags HTML, pipes e quebras de linha), não como marcação ativa.
O pacote extraído repete a verificação individual e a saída Markdown.
Os testes de geração conferem aliases, 2 MiB exatos e +1 byte, limite
efetivo mesmo com tamanho desatualizado e modo restrito do ZIP em POSIX.

As regressões de coleção simulam alteração externa de mesmo tamanho após a
leitura do descritor e, em POSIX, substituição do arquivo aberto. A CLI deve
recusar antes de fazer HTTP ou gravar relatório, preservar a versão externa e
não reproduzir o caminho privado. A validação offline também deve recusar.
Não se afirma detecção de toda corrida possível; use fontes e diretórios estáveis.
