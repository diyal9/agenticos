---
source_sha: "4acfa33d0586"
---

# Regresión del estado inicial al restaurar la posición del editor — 2026-12-11 { #editor-position-recovery-initial-state-regression-2026-12-11 }

## Regresión observada { #observed-regression }

La primera ejecución completa de CI para restaurar el editor detectó diez fallos en las pruebas existentes de workflow-node, canvas-note, canvas-toolbar y workflow-canvas. Montar el lienzo borraba un nodo o grupo de conexiones ya seleccionado, el ámbito de un bucle y los controles asociados para cambiar el tamaño. Las pruebas centradas únicamente en el editor habían pasado, pero no cubrían abrir el lienzo con un estado de navegación explícito.

## Invariante y causa { #invariant-and-cause }

Las acciones del usuario y el estado de navegación explícito tienen prioridad sobre las coordenadas de vista recordadas. La implementación inicial siempre escribía selection, scopePath y editingNodeId durante la restauración, incluso cuando no había datos en el navegador, había un estado cerrado o se hacía referencia a un nodo eliminado. La secuencia era: montaje → efecto de restauración → reinicio de selección o ámbito global del editor → falta del contorno de selección, las acciones o el lienzo del bucle. Es un defecto del estado de vista del editor; no afecta a la ejecución ni al comportamiento del backend.

## Corrección acotada { #narrow-repair }

Aplica un nodo recordado válido solo a un editor sin estado previo: sin nodos o conexiones seleccionados, nodo ampliado, ruta de ámbito ni objetivo que mostrar. Si no hay memoria utilizable, conserva el estado explícito del almacén; el recuerdo de un nodo inexistente pasa a cerrado. Mantén la inspección del run de solo lectura. Un editor ya montado sigue borrando la vista de la cuenta u organización anterior cuando cambia la autoridad. No cambies las expectativas de las pruebas existentes del lienzo ni el mecanismo de ejecución.

## Verificación { #verification }

La regresión dirigida cubre los cuatro archivos originales de pruebas del lienzo, nuevas pruebas del hook para selección explícita, selección de conexiones, ámbito de bucle, objetivo que mostrar e inspección ampliada, además de las suites existentes del depurador de nodos y el editor rápido. La persona responsable registra los resultados en los logs de los artefactos de entrega. El UAT en navegador del nuevo código sigue pendiente hasta disponer de una compilación exacta; el UAT de código anterior no debe presentarse como aceptación de este código.

Resultados dirigidos de la implementación corregida: pasaron los casos originales de workflow-node y canvas-note; pasaron 56 casos de canvas-toolbar/workflow-canvas; pasaron las suites del depurador de nodos y el editor rápido; la última tanda del hook pasó los 19 casos. La cobertura del hook es del 100% de sentencias, funciones y líneas, y del 98,30% de ramas. ESLint del hook modificado pasó.

La nueva fixture de remontaje que había fallado conservaba una selección explícita del almacén; se corrigió para ejecutar store.load/seedGraph y representar una recarga real del navegador, sin cambiar ninguna expectativa existente del lienzo. La aceptación en navegador del nuevo código sigue pendiente.
