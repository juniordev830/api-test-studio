# Totais coerentes na exportação local

Os contadores `passed` e `failed` devem refletir os valores de
`passed` dos casos, não apenas somar `total`. Se o resultado fornecido
traz `success`, ele deve ser booleano e só verdadeiro se não houver
falhas. Resultados antigos que omitem `success` continuam aceitos.

Uma inconsistência causa erro antes de emitir JSON, Markdown ou JUnit.
O formato dos relatórios válidos, o comportamento das solicitações e
a avaliação de cada caso não mudam.
