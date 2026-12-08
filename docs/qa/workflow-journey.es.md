---
source_sha: "bd1afde57de6"
---

# Verificación del recorrido del workflow { #workflow-journey-verification }

La prueba en el navegador local comienza en el catálogo. Crea un workflow privado con un trigger Manual y un paso Output. Agrega el paso desde el puerto del trigger, comprueba la conexión tras recargar, publica el borrador y ejecuta la versión publicada. La salida guardada debe coincidir con el texto ingresado en el paso. Solo se archiva y elimina el workflow de prueba.

| Recorrido | Problema observado y cambio | Comprobación de regresión |
| --- | --- | --- |
| Chat → conversación nueva | Sin agente predeterminado podía quedar seleccionado un workflow de un solo uso. Abrir una conversación nueva o distinta borra la selección. | El nuevo cuadro de mensaje no tiene un workflow como destino. La tarjeta de un agente ejecutable abre un chat con él. |
| Bandeja de entrada → aprobaciones de proyectos | Las aprobaciones de proyectos aparecían en inicio y las demás decisiones, en la bandeja. La bandeja enlaza a la sección de proyectos si el miembro puede consultar proyectos. | El enlace lleva a las aprobaciones pendientes. Se oculta si el miembro no tiene acceso. |
| Trigger de tabla publicado → abrir tabla | El panel leía la tabla del borrador. Ahora usa el trigger correspondiente del grafo publicado. | Si el borrador apunta a otra tabla, el enlace sigue llevando a la tabla publicada. |
| Editor → Eliminar → Deshacer | La biblioteca del grafo eliminaba la conexión y el nodo por separado. El historial también podía agrupar una adición y una eliminación rápidas. El atajo registra una transacción con su propia entrada en el historial. | Agrega un paso conectado y elimínalo de inmediato. Un solo Deshacer restaura el nodo y su conexión antes de publicar. |
| Paso de conocimientos → elegir fuente | La carga y los errores parecían un catálogo vacío. El selector muestra estados distintos. | Reintentar vuelve a leer la lista. La base seleccionada se abre en otra pestaña y el borrador sigue disponible. |
