# Database Workbench

Interact directly with your server databases—including database engines running inside Docker containers or natively on the host.

<img class="only-light" src="/screenshots/databases-light.png" alt="Database Workbench">
<img class="only-dark" src="/screenshots/databases-dark.png" alt="Database Workbench">

---

## Supported Engines

- **PostgreSQL**: Query editor, table and index inspector, and schema diagrams.
- **MySQL / MariaDB**: Database browser, table records view, and SQL console.
- **MongoDB**: Collection browser, document viewer, and JSON query runner.
- **Redis**: Keys with their type, value and TTL, and a console for Redis commands.
- **SQLite**: Local file inspection, schema analyzer, and lightweight queries.

---

## Read-Only Until You Allow Changes

A new connection can only read. Queries that change data (`INSERT`, `UPDATE`, `DELETE` and schema changes) work after you allow them in the settings of the connection. Users with the **Viewer** role can always only read. See [Roles & Scopes](../security/rbac.md).

---

## Interactive ER Diagrams

7Server can automatically generate interactive Entity-Relationship (ER) visual diagrams from your database schemas, displaying foreign keys, primary keys, and relational cardinality.

