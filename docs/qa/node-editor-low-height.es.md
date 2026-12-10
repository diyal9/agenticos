---
source_sha: "bdc04fe8f23e"
---

# Panel del paso en pantallas de teléfono bajas { #node-workspace-on-short-phone-viewports }

2026-12-11. Alcance: solo la interfaz del editor del paso; sin cambios en la ejecución.

Invariante: a 390×700, desplegar los metadatos debe conservar un resultado desplazable y mantener visibles los botones de corrección y nueva prueba.

Evidencia del navegador con 4eafb9ba9: el panel dentro del lienzo comenzaba en y292 y solo medía 391 px. Los metadatos ocupaban 173,5 px; el resultado quedó en 32 px y el pie terminó en y740, fuera de una pantalla de 700 px. Los eventos y el estado eran correctos: se desplegaban los detalles de la misma ejecución. La causa era la posición absoluta dentro del lienzo bajo, no el sondeo ni la ejecución.

Corrección: por debajo del punto de adaptación medio existente, el mismo panel montado usa una posición fija con margen. En escritorio sigue acoplado al lienzo. Cerrar devuelve al lienzo. No se crea otro editor, estado de entrada, hook de ejecución ni sesión. Se mantienen los tokens y controles existentes del producto. La comprobación incluye 390×700, metadatos desplegados, desplazamiento del resultado, las mismas entradas y resultados al ampliar y actualizar, y ningún inicio automático. API y worker conservan la imagen inmutable daily82cf.

Las evidencias de la nueva prueba acompañan al candidato final inmutable en el informe aislado de aceptación node-editor-debug-polish. No hace falta una refactorización amplia: el defecto procede de una única restricción adaptable de posición.
