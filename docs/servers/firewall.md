# Centralized Firewall (UFW) & SSH Lockout Safeguards

Managing iptables or UFW rules across multiple VPS machines is prone to fatal operator error—especially accidentally locking yourself out of SSH.

7Server introduces a **Centralized Firewall Control Panel** with built-in **SSH Lockout Prevention**.

<img class="only-light" src="/screenshots/ports-light.png" alt="Listening Ports & Firewall Manager">
<img class="only-dark" src="/screenshots/ports-dark.png" alt="Listening Ports & Firewall Manager">

---

## The SSH Lockout Safeguard

7Server refuses changes that would certainly cut off its own SSH access:

- blocking the SSH port it uses for this server
- deleting the only rule that allows SSH on that port
- turning UFW on while a saved rule blocks that port. Turning it on adds a rule that allows it first.

### Changes that undo themselves

Some lockouts cannot be seen beforehand. For example, the remaining SSH rule only allows another address, or a router forwards a different port to the server. So deleting a rule, adding a `DENY` rule and turning UFW on are made on trial:

1. The server saves its current rules and starts a countdown of 40 seconds.
2. The change is made, and 7Server logs in again on a new connection.
3. If that works, the change stays. This usually takes a few seconds.
4. If not, the server puts the saved rules back by itself, also when 7Server is stopped or offline. The dashboard then says that the change was undone.

Changes to one server are made one after the other. A change you make during the countdown waits for it.

The countdown covers changes made on this page, not `ufw` commands in the terminal or from the Copilot. It checks that 7Server can log in, not that your own computer can.

---

## Quick Presets

Easily open standard service ports with one click:
- `HTTP (80)`: Web traffic
- `HTTPS (443)`: Secure SSL traffic
- `SSH (22)`: Secure Shell access
- `MySQL (3306)`: Database connections (recommend restricting to specific source IP)
- `PostgreSQL (5432)`: PostgreSQL connections
- `Redis (6379)`: In-memory store (recommend restricting to private VPC IP)

---

## Adding Custom Rules

- **Port / Service**: Port number or range (e.g., `8080`, `3000:3005`).
- **Protocol**: `TCP`, `UDP`, or `Any`.
- **Action**: `ALLOW` (allow incoming traffic) or `DENY` (drop packets).
- **Source IP Filter**: Restrict traffic to a specific management IP (e.g., `203.0.113.50`) or leave blank for anywhere (`0.0.0.0/0`).

