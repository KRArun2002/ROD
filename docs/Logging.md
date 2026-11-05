# Logging

Both services write structured logs to rotating files and to the terminal. Each can be configured independently via environment variables in their respective `.env` files.

---

## Inference Service (Python)

**File:** `inference-service/logger.py`  
**Log file:** `logs/inference/inference.log` (default)

### Usage

```python
from logger import get_logger
log = get_logger(__name__)

log.info("something happened", extra={"key": "value"})
log.warning("watch out")
log.error("something failed")
```

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `LOG_LEVEL` | `INFO` | Minimum level written to the **file**. One of `DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL`. |
| `LOG_CONSOLE_LEVEL` | same as `LOG_LEVEL` | Minimum level printed to the **terminal**. Set higher than `LOG_LEVEL` to reduce terminal noise while keeping full detail in the file. |
| `LOG_DIR` | `<inference-service>/logs` | Directory for log files. |
| `LOG_FILE` | `inference.log` | Log file name. |
| `LOG_FORMAT` | `json` | `json` for structured JSON (recommended in production) or `text` for human-readable output. |
| `LOG_MAX_BYTES` | `10485760` (10 MB) | Maximum size of a single log file before it rotates. |
| `LOG_BACKUP_COUNT` | `5` | Number of rotated backup files to keep. |

### Third-party loggers captured

The following loggers are routed through the same handlers so their output lands in the same file and format:

- `uvicorn`, `uvicorn.error`, `uvicorn.access`
- `rf-detr`

---

## Backend (Node.js)

**File:** `backend/src/utils/logger.js`  
**Log file:** `logs/backend/backend.log` (default)

### Usage

```js
const logger = require('./utils/logger')

logger.info({ key: 'value' }, 'something happened')
logger.warn('watch out')
logger.error({ err }, 'something failed')
```

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `LOG_LEVEL` | `info` | Minimum level written to the **file**. One of `trace`, `debug`, `info`, `warn`, `error`, `fatal`. |
| `LOG_CONSOLE_LEVEL` | same as `LOG_LEVEL` | Minimum level printed to the **terminal**. Set higher than `LOG_LEVEL` to reduce terminal noise while keeping full detail in the file. |
| `LOG_DIR` | `<backend>/logs` | Directory for log files. |
| `LOG_FILE` | `app.log` | Log file name. |
| `LOG_FORMAT` | `pretty` in development, `json` in production | `pretty` for colourised human-readable output or `json` for structured output. |

---

## Querying the logs

### Inference service (`logs/inference/inference.log`)

The inference log uses **text** format by default (`LOG_FORMAT=json` can switch it to JSON — see env vars above). Text format looks like:

```
2026-05-07T14:45:53+1000 [WARNING] rf-detr - Checkpoint has 90 classes but model is configured for 13.
```

**Filter by level:**

```bash
grep '\[ERROR\]' logs/inference/inference.log
grep '\[WARNING\]' logs/inference/inference.log
```

**Filter by logger name (source module):**

```bash
grep ' rf-detr - ' logs/inference/inference.log
grep ' model - ' logs/inference/inference.log
```

**Filter by date:**

```bash
grep '^2026-05-07' logs/inference/inference.log
```

**If you switch to JSON format** (`LOG_FORMAT=json`), use `jq`:

```bash
# All errors
jq 'select(.level == "ERROR")' logs/inference/inference.log

# All rf-detr messages
jq 'select(.name == "rf-detr")' logs/inference/inference.log

# Messages within a time range
jq 'select(.timestamp >= "2026-05-07T00:00:00" and .timestamp <= "2026-05-07T23:59:59")' logs/inference/inference.log
```

---

### Backend (`logs/backend/backend.log`)

The backend log is always **JSON** (one object per line). Use `jq` to query it:

```bash
# All errors
jq 'select(.level == "ERROR")' logs/backend/backend.log

# All completed HTTP requests
jq 'select(.msg == "request completed")' logs/backend/backend.log

# Slow requests (response time > 5 seconds)
jq 'select(.responseTime > 5000) | {method: .req.method, url: .req.url, responseTime}' logs/backend/backend.log

# All POST /api/detect requests
jq 'select(.req.method == "POST" and (.req.url | startswith("/api/detect")))' logs/backend/backend.log

# Failed detections
jq 'select(.msg == "Detection complete" and .status == "error")' logs/backend/backend.log

# Messages within a time range
jq 'select(.time >= "2026-05-07T00:00:00Z" and .time <= "2026-05-07T23:59:59Z")' logs/backend/backend.log
```

---

## Log directory layout

Both services are configured (via `LOG_DIR` in their `.env` files) to write into a shared `logs/` folder at the project root:

```
logs/
  inference/
    inference.log
  backend/
    backend.log
```
