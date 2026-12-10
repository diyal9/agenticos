---
source_sha: "6d714b90706e"
---

# Panel del paso en pantallas de teléfono bajas { #node-workspace-on-short-phone-viewports }

2026-12-11. Alcance: solo la interfaz del editor del paso; sin cambios en la ejecución.

Invariante: a 390×700, desplegar los metadatos debe conservar un resultado desplazable y mantener visibles los botones de corrección y nueva prueba.

Evidencia del navegador con 4eafb9ba9: el panel dentro del lienzo comenzaba en y292 y solo medía 391 px. Los metadatos ocupaban 173,5 px; el resultado quedó en 32 px y el pie terminó en y740, fuera de una pantalla de 700 px. Los eventos y el estado eran correctos: se desplegaban los detalles de la misma ejecución. La causa era la posición absoluta dentro del lienzo bajo, no el sondeo ni la ejecución.

Corrección: por debajo del punto de adaptación medio existente, el mismo panel montado usa una posición fija con margen. En escritorio sigue acoplado al lienzo. Cerrar devuelve al lienzo. No se crea otro editor, estado de entrada, hook de ejecución ni sesión. Se mantienen los tokens y controles existentes del producto. La comprobación incluye 390×700, metadatos desplegados, desplazamiento del resultado, las mismas entradas y resultados al ampliar y actualizar, y ningún inicio automático. API y worker conservan la imagen inmutable daily82cf.

Las evidencias de la nueva prueba acompañan al candidato final inmutable en el informe aislado de aceptación node-editor-debug-polish. No hace falta una refactorización amplia: el defecto procede de una única restricción adaptable de posición.

La revisión posterior de la barra del script encontró botones de 32 px en teléfono con solo 2 px de separación. Sus áreas táctiles ampliadas podían solaparse; por ello la barra usa botones reales de 44 px en teléfonos y con punteros táctiles. La preparación de la prueba queda al principio del pie, lejos de la esquina habitual del asistente flotante. La nueva prueba comprueba dimensiones calculadas y pulsaciones reales. Los controles globales y la ejecución no cambian.
