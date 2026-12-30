# FABRIC web + Python · revisión 2
Incluye el panel de agentes web y una segunda comprobación local en Python.

El navegador sigue siendo autónomo. Solo WEB-LM330 activa la captura. El adaptador vincula un permiso único al inicio de una llamada posterior por host y texto exacto en memoria. Conserva un identificador aleatorio, los identificadores de llamada y herramienta, SKU y días. La comprobación web exige una herramienta de catálogo descendiente de esa llamada con una respuesta completa en la vista previa, y comprueba la respuesta final por separado. Ante varias llamadas, una vista truncada, falta de evidencia o registros anteriores, el vínculo queda sin confirmar. La fuente es una traza local. No demuestra causalidad, autenticidad del proveedor ni una contrafirma. Una respuesta puede contener datos inventados incluso si el valor coincide.

## Validación
Con las dependencias de la rama instaladas y Node 22.23.4, ejecutar desde la raíz:

    node scripts/runtime.mjs
    cd apps/web
    node handoff.test.mjs
    node_modules/.bin/tsc
    node_modules/.bin/vite build --configLoader runner
    cd ../..
    python3 audit/check.py audit/example.json
    python3 audit/bench.py

Para un recibo WEB-LM330 descargado, comprobar primero su firma y cadena en FABRIC y revisar la identidad del firmante. Ejecutar python3 audit/check.py ruta/al/recibo.json para contrastar campos localmente. Admite varios archivos de hasta 8 MiB cada uno. Código 0 si todos coinciden, 1 en caso contrario. No necesita red ni paquetes de terceros. No usar FIELDS_MATCH como autorización. Python no recibe el texto original del permiso ni la traza completa. No comprueba firmas ni reconstruye la llamada. example.json es un subconjunto sintético sin firma para pruebas.

Medición local con Python 3.14 sobre 539 bytes sintéticos, mediana de cinco lotes de 10 000 iteraciones de análisis JSON y comparación en memoria. Aproximadamente 0.014 ms por registro. Excluye arranque, disco, firma, navegador, red y modelos. No hay comparación entre lenguajes. Pendiente medir percentiles por etapa con cargas representativas y probar el flujo completo en navegador, incluidos rechazo y pérdida de conexión. No se añadió C++.

## Verificación independiente de firmas

Desde la raíz, con Python 3.11 o posterior, instalar la dependencia en un entorno virtual y ejecutar:

    python3 -m venv .venv
    . .venv/bin/activate
    python3 -m pip install -r audit/requirements.txt
    node audit/interop.mjs
    python3 audit/verify.py receipt.json --trust-key "$FABRIC_KEY_ID"

Configurar FABRIC_KEY_ID con el identificador sha256 completo que muestra el workspace emisor en Manage this workspace. Confirmarlo por un canal independiente con el responsable del workspace. No copiarlo del recibo que se verifica. Si cambia la clave, confirmar la nueva antes de aceptarla. La verificación funciona sin red una vez instalada la dependencia.

| Salida | Código | Interpretación |
| --- | --- | --- |
| VALID_PINNED | 0 | Firma, integridad y coincidencia con la clave especificada |
| INVALID_OR_UNSUPPORTED | 1 | No se pudo validar el archivo o su formato |
| VALID_UNTRUSTED | 2 | Firma válida con una clave distinta o sin clave de referencia |

El verificador comprueba la firma ECDSA P-256 de FABRIC v1, el contenido del recibo, la secuencia y enlaces de eventos, referencias de evidencia, estado y resumen del resultado. Acepta JSON UTF-8 de hasta 8 MiB con números enteros seguros para JavaScript. Rechaza decimales y notación exponencial para evitar discrepancias de serialización. El ejemplo de check.py carece de firma y debe rechazarse aquí.

La firma corresponde a una clave del navegador. No demuestra la identidad de la persona, la participación firmada del proveedor, la vigencia de la clave ni la exactitud de los datos. No hay servicio de revocación. El programa check.py sigue siendo una comprobación de campos independiente.
