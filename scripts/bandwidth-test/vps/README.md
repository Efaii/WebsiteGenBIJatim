# Origin-side instrumentation (`scripts/bandwidth-test/vps/`)

Ground-truth measurement of **how many bytes the VPS origin pushes toward Cloudflare's
edge** — the traffic that competes for the ~20 Mbps VPS uplink.

These scripts run **on the VPS** (`ssh -i ~/.ssh/id_ed25519_genbijatim root@43.156.68.148`).
They are read-only observers: they never modify, restart, or reconfigure the production
containers. The only thing they write is JSON/TSV output.

---

## 1. Why this is the right metric

The site is served through a **Cloudflare Tunnel**. The VPS is not directly reachable from
the internet; the `cloudflared` container dials *out* to Cloudflare's edge.

```
visitor ──► Cloudflare edge ──► [QUIC tunnel] ──► cloudflared (172.20.0.6)
                                                        │
                                                        ▼
                                                     caddy :80
                                                        │
                                          ┌─────────────┴─────────────┐
                                          ▼                           ▼
                                     web :3000                    api :5000
```

Bytes the origin sends up the tunnel are **exactly** the bytes that compete for the VPS
uplink. This metric is immune to the load generator's own internet speed, which is why it
is the correct thing to measure.

### The counter direction rule (important)

A veth pair is `(host-side vethN) <-> (container eth0)`. A frame the **container transmits**
is counted as **RX on the host-side veth**:

| host-side veth | container eth0 |
|---|---|
| `rx_bytes` | `tx_bytes` — bytes the container **SENT** |
| `tx_bytes` | `rx_bytes` — bytes the container **RECEIVED** |

**Verified on this host:** for all five containers the two agree with a difference of
**exactly 0** (`/sys/class/net/<veth>/statistics/rx_bytes` vs the container's
`tx_bytes` read from `/proc/<pid>/net/dev`).

Therefore:

```
origin_egress_bytes  = rx_delta(cloudflared_veth)   # toward the edge = uplink cost
origin_ingress_bytes = tx_delta(cloudflared_veth)   # responses from the edge back in
```

> Do **not** use `tx_delta` for origin egress. It is not zero (cloudflared's eth0 also
> carries intra-bridge traffic to caddy), but it is the **wrong direction**.

---

## 2. Quick start

```bash
# 0) copy the scripts to the VPS (once)
scp -i ~/.ssh/id_ed25519_genbijatim scripts/bandwidth-test/vps/*.sh \
    root@43.156.68.148:/tmp/bwtest/
ssh -i ~/.ssh/id_ed25519_genbijatim root@43.156.68.148 'chmod +x /tmp/bwtest/*.sh'
```

```bash
# 1) map containers -> veth (derived live, never hardcoded)
/tmp/bwtest/veth-map.sh

# 2) one JSON snapshot of all counters + host/container resources
/tmp/bwtest/net-snapshot.sh --pretty | head -40

# 3) wrap a load test; get the origin-egress delta for the window
/tmp/bwtest/run-sampler.sh --baseline 15 --quiet-wait 120 --label before -- \
    node /tmp/bwtest/harness/load.js --visitors 200

# 4) watch the uplink saturate live (the bottleneck proof)
/tmp/bwtest/run-sampler.sh --watch 120 --interval 1 --label after \
    --jsonl /tmp/bwtest/watch.jsonl

# 5) prove the instrument is correct + calibrate the overhead constant
/tmp/bwtest/validate.sh --fetches 10
```

---

## 3. `veth-map.sh` — container → host veth

```bash
veth-map.sh [--project NAME] [--json|--table|--shell]
```

**Method** (`nsenter-peer-ifindex`): read the peer ifindex out of the container's own
network namespace, then match it against `/sys/class/net/veth*/ifindex`:

```bash
pid=$(docker inspect -f '{{.State.Pid}}' <container>)
nsenter -t "$pid" -n ip -o link show eth0     # -> "5011: eth0@if5012: ..."
#                                          ^^^^ peer ifindex -> /sys/class/net/veth*/ifindex
```

Two methods that **do not work** here, and why they are avoided:

- `nsenter -t <pid> -n cat /sys/class/net/eth0/iflink` → returns `2` for *every*
  container (a known quirk in this environment).
- `docker exec <c> cat /sys/class/net/eth0/iflink` → works for api/web/db/caddy, but the
  **cloudflared image is distroless** (no `sh`, no `cat`), so it cannot work for the one
  container that matters.

The `ip`-based method works for **all five**, including distroless cloudflared. A
by-elimination fallback exists for robustness but is not needed on this host.

**Output formats:** `--table` (default, human), `--json` (machine), `--shell`
(`CLOUDFLARED_VETH=...`, easy to `eval`).

Containers are selected by the `com.docker.compose.project` label, so unrelated
containers (e.g. a teammate's temporary `edge-emulator`) are correctly ignored.

---

## 4. `net-snapshot.sh` — one JSON snapshot

```bash
net-snapshot.sh [--project NAME] [--fast] [--pretty] [--no-docker-stats]
```

Emits a single JSON object containing:

- `interfaces` — `rx_bytes`/`tx_bytes`/packets/errors/drops for every host veth + `eth0`
- `containers` — per service: `veth`, `pid`, `veth_rx_bytes`, `veth_tx_bytes`, and
  exact cgroup v2 `cpu_usage_usec`, `memory_current_bytes`, `pids_current`
- `host` — `/proc/stat` jiffies (total/idle/busy), per-CPU jiffies, loadavg, meminfo
- `derived` — the direction-corrected origin view (`origin_egress_bytes_cumulative` etc.)
- `docker_stats_informational` — the `docker stats` sample (see caveat below)

**Cgroup v2, not `docker stats`, for the deltas.** `cpu.stat usage_usec` and
`memory.current` are exact monotonic counters, so two snapshots difference into a true
interval cost. `docker stats --no-stream` is a *sampled percentage* (it sleeps ~1.5 s and
reports a pre-computed rate), so it is included for human inspection only and is never
used for delta math. Use `--fast` to skip it entirely when bracketing a load test.

---

## 5. `run-sampler.sh` — the delta report

```bash
run-sampler.sh [options] [--] [command [args...]]
```

Takes a "before" snapshot, runs the command (or sleeps `--duration`), takes an "after"
snapshot, and prints a JSON delta report whose headline field is:

```json
"origin": {
  "veth": "vethc2bcbf2",
  "origin_egress_bytes": 8109484,
  "origin_egress_mbps": 8.4496,
  "origin_ingress_bytes": 7922591,
  "direction_rule": "origin_egress_bytes = rx_delta(cloudflared host veth); host veth rx == container eth0 tx (container SENT)"
}
```

It also reports per-container `rx_delta_bytes` / `tx_delta_bytes` /
`cpu_percent_of_one_core` / `cpu_percent_of_machine` / memory delta, and host CPU%/load.

### Exact delta-report key names

Use these when parsing the JSON — they are not all spelled the way you might guess.

| Path | Meaning |
|---|---|
| `origin.origin_egress_bytes` | **headline**: bytes the origin pushed toward the edge |
| `origin.origin_egress_mbps` | same, as a rate over the window |
| `origin.origin_ingress_bytes` / `origin_ingress_mbps` | edge → origin (NOT the uplink cost) |
| `origin.veth` | resolved cloudflared veth |
| `host.cpu_percent` | host CPU busy % over the window (note: `cpu_percent`, not `cpu_busy_percent`) |
| `host.mem_total_bytes` / `mem_available_before_bytes` / `mem_available_after_bytes` | host memory |
| `host.load1_before` / `load1_after` | load average either side of the window |
| `containers.<svc>.rx_delta_bytes` / `tx_delta_bytes` | per-container veth deltas |
| `containers.<svc>.cpu_percent_of_one_core` / `cpu_percent_of_machine` | cgroup v2 exact CPU |
| `containers.<svc>.cpu_usec_delta` | raw `cpu.stat usage_usec` delta |
| `containers.<svc>.mem_before_bytes` / `mem_after_bytes` / `mem_delta_bytes` | cgroup v2 memory |
| `containers.<svc>.veth` / `container` | interface and container name |
| `clean` | `true` only when the window was uncontaminated |
| `warnings` | human-readable list; read this before trusting the delta |
| `baseline` / `window` / `series` / `label` | idle pre-sample, window timing, optional time series |

In `net-snapshot.sh` the host memory keys are the `/proc/meminfo` names themselves —
`MemTotal`, `MemAvailable`, `MemFree`, `Cached`, `Buffers` — in bytes.

| Option | Purpose |
|---|---|
| `--duration SECONDS` | sample this long when no command is given (default 30) |
| `--baseline SECONDS` | idle pre-sample, to quantify the background/noise floor |
| `--quiet-wait SECONDS` | wait for the origin to go quiet before starting |
| `--quiet-threshold B/s` | "quiet" means below this egress rate (default 200000) |
| `--poll SECONDS` | also record a time series during the window |
| `--out FILE`, `--pretty` | write JSON to a file / pretty-print |
| `--with-docker-stats` | include the slow `docker stats` sample in the snapshots |

**Contamination guard.** The VPS is shared. If the idle baseline shows background egress
that is a large fraction of the measured window, the report emits a `NOISE:` warning and
tells you to treat the delta as an **upper bound**. Always read `warnings` and `clean`.

### `--watch` mode — live uplink saturation curve

```bash
run-sampler.sh --watch 120 --interval 1 --label after --jsonl /tmp/bwtest/watch.jsonl
run-sampler.sh --watch 120 -- node /tmp/bwtest/harness/load.js --visitors 200
```

Polls the same `rx_bytes` counter every `--interval` seconds and prints instantaneous
Mbps with a bar chart, then a summary:

```
  t(s)   interval   origin_egress      Mbps   load1
  -----  ---------  --------------  --------  -----
    1.0    1.009s         313342     2.484   1.79  ########################################
    2.0    1.009s            346     0.003   1.65

  SUMMARY  peak=2.484 Mbps  mean=0.279 Mbps  total=316531 bytes  span=9.1s
           saturated(>=18.0 Mbps): 0/10 intervals (0.0%), longest run 0.0s
```

This is the **plateau-then-collapse proof**: during a load test you watch origin egress
climb and then flat-line at the uplink ceiling. `--threshold MBPS` defines "saturated"
(default 18), and the summary reports the fraction of intervals saturated plus the
longest continuous saturated run.

Elapsed time is taken from `date +%s%N` per sample, so each rate uses the **true**
interval — a bare `sleep 1` drifts and would bias the Mbps figures.

Watch mode and delta mode read the *same* counter, so they cannot disagree.

---

## 6. `validate.sh` — does the instrument actually work?

```bash
validate.sh [--fetches N] [--linearity] [--expect-overhead PCT] [--tolerance PCT]
```

Fetches a known byte count through the real public path, cache-busted so the edge must go
to origin, and compares the client payload against the cloudflared veth RX delta.

**A cache buster is mandatory.** Without one Cloudflare serves a `HIT` and the origin sees
only a few KB of revalidation — which looks exactly like a broken instrument.
Confirmed: first cache-busted request is `cf-cache-status: MISS`, the identical URL is then
`HIT`.

### Expected result: ~+4.8%, and that is a PASS

The veth counter is **exact** — it is a kernel interface counter, not an estimate. The gap
against payload is real **wire overhead**: QUIC/tunnel framing plus HTTP headers.

Measured (10 × 773,698 B, clean window):

```
  measured payload total    : 7736980
  MEASURED origin_egress    : 8109484   (sum of per-fetch cloudflared veth rx_bytes deltas)
  per-fetch samples in band : 10/10   (outliers: 0)
  per-fetch overhead        : median 4.817%  p10 4.733%  p90 4.921%
  aggregate error vs payload: +4.81%
```

**Calibration constant: origin uplink ≈ client payload × 1.048** (this host).

### Why per-fetch rather than one aggregate delta

A single before/after aggregate **cannot distinguish a clean run from a contaminated one**:
one mid-window burst from another agent inflates the total while the surrounding idle
probes still read quiet. This was observed directly — an aggregate of **+13.6%** when every
individual fetch measured **4.8%**.

So each fetch is measured on its own; a fetch is a clean sample unless background traffic
lands inside its ~0.5 s window, in which case it appears as an outlier. The reported
statistic is the **median**, robust to a minority of contaminated samples. A live example
from a contaminated attempt:

```
  fetch  6/10  payload=773698  origin_delta=1371671  overhead=+77.29%   <- outlier
  fetch  7/10  payload=773698  origin_delta=965610   overhead=+24.80%   <- outlier
  ...
  median=4.829% p10=4.659% p90=77.288%; in-band 8/10, outliers 2
```

The median stayed correct at 4.83% while the aggregate would have been badly wrong.

`--linearity` sweeps 5/10/20 fetches to show overhead scales linearly with bytes sent.

---

## 7. Interpreting results

- **`origin_egress_bytes` is the ground truth** for uplink cost during the window.
- **Multiply client-side payload totals by ~1.048** to estimate origin uplink.
- **Check `warnings` / `clean` first.** A contaminated window is an upper bound.
- **Distinguish cache classes.** `cf-cache-status: DYNAMIC` means every request reaches the
  origin; `HIT` means the edge absorbed it. Sizes measured on a HIT describe edge
  delivery, not origin uplink cost.
- **Packet counts on veth are unreliable** (GSO/super-packets make B/pkt ~5,000-8,000, far
  above MTU). Trust byte counters only.

### Cross-check against real internet egress (independent corroboration)

During a load test the cloudflared veth RX rate was compared with host `eth0` TX (total
real internet egress) over 24 one-second intervals:

```
     cf_rx_Mbps   eth0_tx_Mbps   cf/eth0
          29.64          31.14     0.952
          23.99          25.07     0.957
          24.83          26.11     0.951
          ...            ...       ...
```

Ratio **0.94-0.97 (mean ~0.955)** — origin egress is ~95% of all real internet egress on
this host, which is what the tunnel architecture predicts (almost everything the VPS sends
outbound goes up the tunnel; the remainder is DNS/QUIC control traffic).

### Measured uplink ceiling: ~24-25 Mbps, and it is NOT enforced at ~20 Mbps

Sustained load (24 concurrent workers) held origin egress flat at a **24.2-24.8 Mbps**
plateau, with host `eth0` TX at **24.9-26.4 Mbps**. Peak observed 30-33 Mbps on the first
interval.

There is **no traffic shaping** on the VPS:

```
$ tc qdisc show dev eth0
qdisc mq 0: root
qdisc fq_codel 0: parent :2 ...
qdisc fq_codel 0: parent :1 ...
$ tc -s class show dev eth0
class mq :1 root    Sent 13400916591 bytes ... (dropped 0, overlimits 0 requeues 5)
class mq :2 root    Sent 12811185476 bytes ... (dropped 0, overlimits 4 requeues 4)
```

Default multiqueue with `fq_codel`; **`overlimits 0`**, no `tbf`/`htb` rate limiter, and the
NIC reports no fixed link speed (`Speed: Unknown!`, a virtualised NIC). So the ~20 Mbps
figure is **not a hard local cap** — the observed ~25 Mbps plateau is the real achievable
rate, and it is likely set by the path/instance bandwidth rather than by any configured
limit. Treat "~20 Mbps" as an approximation, not a measurement.

This matters for the capacity conclusion: a saturated uplink plateaus at the rate the
instrument actually observes, so the watch curve — not the assumed 20 Mbps — is the
authoritative ceiling.

## 8. Environment notes

- VPS: Debian, 2 vCPU, 1973 MB RAM, Docker Compose project `genbi-jatim`.
- Present: `curl`, `node` (v20.20.2), `python3`, `ip`, `nsenter`, `ss`, `tc`, `iptables`.
- **`jq` is NOT installed** — these scripts use `python3` for all JSON handling.
- Absent: `vnstat`, `iftop`, `nload`.
- Caddy publishes `127.0.0.1:80` and `127.0.0.1:443` on the host (not 18080).
- `nsenter` requires root; all scripts check for it and fail fast.

## 9. Files

| File | Purpose |
|---|---|
| `veth-map.sh` | derive container → host veth mapping |
| `net-snapshot.sh` | one JSON snapshot of counters + resources |
| `run-sampler.sh` | before/after delta report; `--watch` time series |
| `validate.sh` | correctness proof + overhead calibration |
| `README.md` | this file |
