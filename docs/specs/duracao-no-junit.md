# Duração na exportação JUnit

A exportação JUnit requer `durationMs` da coleção e de cada caso como
número finito não negativo. Valor ausente, nulo, texto ou número inválido
causa erro, sem devolver XML. Zero é uma medição válida. Os valores
válidos mantêm a conversão para segundos com a precisão existente.

JSON, Markdown, resumo, execução de testes e rede não mudam.
