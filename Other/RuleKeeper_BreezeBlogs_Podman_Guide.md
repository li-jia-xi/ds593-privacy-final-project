# Running RuleKeeper (BreezeBlogs) with Podman on Windows

This guide runs the full RuleKeeper version of BreezeBlogs with Podman. It starts three containers:

| Service | What it is | Address |
|---|---|---|
| `mongo_db` | MongoDB, loaded with the test data | `localhost:27017` |
| `rulekeeper_manager` | RuleKeeper Manager: policies, consents, admin UI | `https://localhost:3031` |
| `rulekeeper_middleware` | BreezeBlogs running with the RuleKeeper Middleware | `http://localhost:3000` |

> Don't start the `breezeblogs` service in `docker-compose.yml`. It's the version **without** RuleKeeper, which the authors use as a baseline.

> **Note:** these steps have not yet been tested on Podman. Step 3 contains every change the project is expected to need.

---

## 1. Install the tools

1. **Podman Desktop** ([podman-desktop.io](https://podman-desktop.io)). On first launch it sets up WSL2 and offers to create a Podman machine. Accept.
2. **Compose:** when Podman Desktop offers to install it, say yes. That installs `docker-compose`, which `podman compose` then uses.
3. **Python 3** ([python.org](https://www.python.org)). Tick "Add to PATH" during installation. You need it for the tests.

## 2. Start the Podman machine

In PowerShell:

```powershell
podman machine init      # first time only
podman machine start
podman info              # should print details without errors
podman compose version   # should print a docker-compose version
```

## 3. Edit the project files

### a) `Dockerfile_manager` and `Dockerfile_middleware` (both files)

- Change `FROM ubuntu:23.04` to the full image name, and add the mirror fix directly below it:

  ```dockerfile
  FROM docker.io/library/ubuntu:23.04
  RUN sed -i -E 's#http://(archive|security).ubuntu.com#http://old-releases.ubuntu.com#g' /etc/apt/sources.list
  ```

  Ubuntu 23.04 is end-of-life and its package servers have moved, so without this `apt-get update` fails. Podman also wants full registry names.

- In the `wget` line that downloads OPA, replace

  ```
  https://github.com/open-policy-agent/opa/releases/latest/download/opa_linux_amd64
  ```

  with

  ```
  https://github.com/open-policy-agent/opa/releases/download/v0.70.0/opa_linux_amd64_static
  ```

  The latest OPA is 1.x, and it rejects the older Rego syntax RuleKeeper's policies are written in. Without this the Manager ends up with no policies.

### b) `docker-compose.yml`

- Change `image: mongo:4.4.6` to:

  ```yaml
  image: docker.io/library/mongo:4.4.6
  ```

- Add network aliases so the hostnames the code uses always resolve. Under `mongo_db:` add:

  ```yaml
      networks:
        default:
          aliases: [mongodb-container]
  ```

  Under `rulekeeper_manager:` add:

  ```yaml
      networks:
        default:
          aliases: [rulekeeper_manager]
  ```

  These may not be strictly needed, but they do no harm and prevent `ENOTFOUND mongodb-container` errors.

## 4. Build and start

```powershell
cd C:\Users\brian\Downloads\breezeblogs_rulekeeper
podman compose up --build -d mongo_db rulekeeper_manager rulekeeper_middleware
```

The first build downloads Ubuntu, Node packages and OPA, so it takes several minutes. When it finishes, check that all three containers are running:

```powershell
podman compose ps
```

## 5. Wait until everything is ready

```powershell
podman compose logs -f mongo_db rulekeeper_manager rulekeeper_middleware
```

Look for these lines:

- **MongoDB:** `mongoimport` lines with `imported successfully` for users, consents, principals, entities, blogposts and advertisers.
- **Manager:** `Build .wasm policy...` for `access_control` and `rulekeeper`, then `HTTPS server listening on port 3031`.
- **Middleware:** after about 30 seconds, `Connected to MongoDB` and `Server is running on http://localhost:3000`.

Press Ctrl+C to stop following the logs. The containers keep running.

## 6. Check that the services respond

- Open `https://localhost:3031` in a browser and accept the self-signed certificate warning. You should see the Manager UI.
- In PowerShell:

  ```powershell
  Invoke-WebRequest -UseBasicParsing http://localhost:3000/logout   # StatusCode 200
  ```

## 7. Run the GDPR tests

```powershell
pip install requests
python gdpr_tests.py
```

It prints `[+] Success` after each of these checks:

1. **Consent:** users who consented can view their blog posts and interests.
2. **Access control:** a normal user is blocked from sending marketing mail (`Access Denied: Operation not allowed`).
3. **Lawful marketing:** the advertiser `google` can send mail, because every seeded user consented to marketing.
4. **Data minimisation:** `/test-maximum-data` is blocked (`Access Denied: Data Transfer not allowed.`).
5. **Purpose limitation:** `/test-purpose-limitation` is blocked the same way.

## 8. Stop and reset

```powershell
podman compose down -v
```

`-v` deletes the database volume, so the next start reloads the seed data. To change the number of seeded users, run this before you start the containers again:

```powershell
python generate_testdata.py 100
```

---

## Troubleshooting

| What you see | Fix |
|---|---|
| `short-name resolution enforced` | An image name is still short. Prefix it with `docker.io/library/`. |
| `apt-get update` fails with 404 errors | The old-releases `sed` line is missing, or it isn't directly below `FROM`. |
| `rego_parse_error` in the Manager logs, or "Number of policies: 0" | OPA isn't pinned to v0.70.0. Fix the `wget` line and rebuild with `podman compose build --no-cache`. |
| `ENOTFOUND mongodb-container` or `rulekeeper_manager` | The network aliases from step 3b are missing. |
| Tests fail at login, and the MongoDB logs have no `mongoimport` lines | The seed script wasn't run. Run `podman compose down -v` and start again. If it still fails, copy the project into your WSL home folder and run it from there. |
| Port already in use | Stop whatever is using port 3000, 3031 or 27017. A local MongoDB service is the usual one on 27017. |

> The authors' `artifact_eval.sh` (performance and storage runs) assumes Linux with `sudo docker`. To use it, run it inside WSL with `docker` replaced by `podman`.
