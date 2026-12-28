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

## All servers at once

The **Firewall** page in the sidebar shows the firewall of every server you may see:

- whether UFW is on, off or not installed, and whether SSH is still allowed
- one list of all rules. The same rule on several servers is one entry, with the servers that have it. Search by port, source or server, for example `3306` to see where MySQL is open.

UFW lists no rules while it is off, so those servers show none.

### Add rules to several servers

This needs the permission `firewall.manage` (Admin or Operator).

1. Click **Add rules to servers**, fill in up to 10 rules and choose the servers.
2. Click **Show what changes**. For each server you see whether a rule is new, is already there, replaces another one, or has no effect because an older rule comes first. UFW uses the first rule that fits. Servers where the rules cannot be used are left out, with the reason: UFW is missing, the server is offline, or the rule blocks its SSH port.
3. Confirm. The result appears for each server.

Rules that are already there are skipped, so you can run the same set again. The set only adds rules. Delete rules on the page of the server itself.

A set with a `DENY` rule is made on trial as described above. The first server goes alone, and the others follow four at a time. If one fails, no further server is changed.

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

- **Port / Service**: One port number (e.g., `8080`). For a range, use `ufw` in the terminal.
- **Protocol**: `TCP`, `UDP`, or `Any`.
- **Action**: `ALLOW` (allow incoming traffic) or `DENY` (drop packets).
- **Source IP Filter**: Restrict traffic to a specific management IP (e.g., `203.0.113.50`) or leave blank for anywhere (`0.0.0.0/0`).

