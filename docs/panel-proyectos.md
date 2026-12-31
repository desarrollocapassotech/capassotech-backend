# Panel general de proyectos

Pantalla del tracker (solo admin, `/admin/panel`) con el estado y los números de cada
producto. Diseño: Claude Doc "Panel general: contrato de API por proyecto v1".

- Cada proyecto expone `GET <api>/admin/resumen` (contrato 1) y lo protege con
  `Authorization: Bearer <clave>`; la clave vive en su variable `PANEL_RESUMEN_CLAVE`.
- El tracker pide el resumen al abrir el panel, en paralelo, con 10 s de espera, y lo
  guarda 15 minutos en memoria. "Actualizar" lo fuerza. No hay consulta periódica (no
  despierta Neon ni Render). Si un proyecto no responde se muestra lo último que llegó.
- Solo pasan al navegador los campos del contrato, normalizados
  (`src/panel-proyectos/panel-proyectos.ts`); "Abrir" solo acepta links https.

## Variables (servicio del tracker en Render)

| Variable | Valor |
| --- | --- |
| `PANEL_FAKTIA_URL` | URL base de la API de Faktia, con `/api` (ej. `https://<servicio>.onrender.com/api`) |
| `PANEL_FAKTIA_CLAVE` | La misma clave que `PANEL_RESUMEN_CLAVE` del backend de Faktia |
| `PANEL_VIALTO_URL` | URL base de la API de Vialto, con `/api` |
| `PANEL_VIALTO_CLAVE` | La misma clave que `PANEL_RESUMEN_CLAVE` del backend de Vialto |

Sin las dos variables de un proyecto, su tarjeta queda "Sin conectar".

## Sumar un proyecto

1. En el proyecto: `GET /admin/resumen` con el contrato 1 y `PANEL_RESUMEN_CLAVE`.
2. En `PROYECTOS_PANEL` (`src/panel-proyectos/panel-proyectos.ts`): una línea con sus
   dos variables.
3. Cargar las variables en Render.

## Pendiente (próximas etapas)

- Foto diaria de madrugada para ver tendencia (necesita una tabla nueva).
- Registro de proyectos en la base con la clave cifrada (hoy van en variables).
- Deploys y accesos desde las APIs de Render, GitHub y Neon; bóveda de credenciales; acciones.
