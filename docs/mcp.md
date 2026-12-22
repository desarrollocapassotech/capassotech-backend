# MCP del tracker (Claude Code y claude.ai)

El backend expone un servidor MCP en `POST /mcp` (Streamable HTTP, sin estado, respuestas JSON) para
que cada persona busque, cree y actualice tareas desde Claude con su propio usuario y los mismos
permisos que tiene en Tareas. Horas y borrado no están.

## Conectarse

- Claude Code: `claude mcp add --transport http tracker <BACKEND>/mcp`, después `/mcp` → tracker → iniciar sesión.
- claude.ai: Configuración › Conectores › Agregar conector personalizado → `<BACKEND>/mcp`.
- El perfil del tracker muestra el comando, la URL y las conexiones abiertas (con Revocar; el admin ve las de todos).

Si varias personas comparten una cuenta de Claude, solo Claude Code (la conexión queda por máquina).

## Herramientas

`proyectos`, `buscar`, `ver`, `crear` (una o varias; épica > historias > subtareas en una llamada con
`ref`/`padreRef`) y `actualizar` (campos, estado y/o comentario). Respuestas en texto corto para
gastar pocos tokens. Código en `src/mcp`.

## OAuth

- Metadatos: `/.well-known/oauth-protected-resource` y `/.well-known/oauth-authorization-server`.
- Registro dinámico (`/oauth/register`), `/oauth/authorize` (redirige al tracker, `/conectar-claude`,
  donde la persona aprueba con su sesión) y `/oauth/token` (PKCE S256, refresh con rotación).
- Tablas `tracker.mcp_clients` y `tracker.mcp_connections` (migración `AddMcpConnections`). Tokens
  hasheados; acceso de 8 h; la conexión vence a los 90 días sin uso.
- Variables: `FRONTEND_PUBLIC_URL` (adónde manda la pantalla de permiso; en develop tiene que ser el
  tracker de QA) y, opcional, `BACKEND_PUBLIC_URL` (si no, se toma del pedido).
