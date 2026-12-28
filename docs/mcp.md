# MCP del tracker (Claude Code y claude.ai)

El backend expone un servidor MCP en `POST /mcp` (Streamable HTTP, sin estado, respuestas JSON) para
que cada persona busque, cree y actualice tareas desde Claude con su propio usuario y los mismos
permisos que tiene en Tareas. El borrado no está. De horas, solo cargar las propias.

## Conectarse

- Claude Code: `claude mcp add --transport http tracker <BACKEND>/mcp`, después `/mcp` → tracker → iniciar sesión.
- claude.ai: Configuración › Conectores › Agregar conector personalizado → `<BACKEND>/mcp`.
- El perfil del tracker muestra el comando, la URL y las conexiones abiertas (con Revocar; el admin ve las de todos).

Si varias personas comparten una cuenta de Claude, solo Claude Code (la conexión queda por máquina).

## Herramientas

`proyectos`, `buscar` (filtra también por responsable, prioridad, vencidas y sprint), `ver`, `tablero`
(columnas, sprints y personas asignables), `sprint` (crear, iniciar, completar), `leer` (documentos y adjuntos de texto o imagen), `documento`
(crear y vincular, vincular, quitar), `actividad` (qué cambió en un período), `horas` (cargar horas propias en una tarea, en dos pasos con
confirmación; en productos quedan como internas y el cliente se marca en la web), `crear` (una o varias; épica > historias > subtareas en una llamada con
`ref`/`padreRef`) y `actualizar` (campos, estado y/o comentario). Respuestas en texto corto para
gastar pocos tokens. Código en `src/mcp`.

## OAuth

- Metadatos: `/.well-known/oauth-protected-resource` y `/.well-known/oauth-authorization-server`.
- Registro dinámico (`/oauth/register`), `/oauth/authorize` (redirige al tracker, `/conectar-claude`,
  donde la persona aprueba con su sesión) y `/oauth/token` (PKCE S256, refresh con rotación).
- Tablas `tracker.mcp_clients` y `tracker.mcp_connections` (migración `AddMcpConnections`). Tokens
  hasheados; acceso de 1 h; la conexión vence a los 30 días sin uso.
- El permiso solo vuelve a claude.ai/claude.com o a localhost (Claude Code); otros con `MCP_REDIRECT_HOSTS`.
- Límites por IP (registro 10/h, permiso 30/min, token 60/min) y 120 llamadas/min por persona. Cada
  llamada queda en el log como `[MCP] <uid> <herramienta> <código>` (sin contenido).
- Solo devuelve datos de tareas (códigos, títulos, estado, nombres, descripciones, comentarios,
  repos y commits/PR). Nunca montos, tarifas, horas ya cargadas, mails ni datos personales. El token
  del MCP no sirve para el resto de la API del tracker.
- Variables: `FRONTEND_PUBLIC_URL` (adónde manda la pantalla de permiso; en develop tiene que ser el
  tracker de QA) y, opcional, `BACKEND_PUBLIC_URL` (si no, se toma del pedido).
