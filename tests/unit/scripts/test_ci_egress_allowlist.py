"""harden-runner egress allowlists must pair the two Go module endpoints.

`egress-policy: block` means an endpoint absent from the list is refused, and
the refusal surfaces as a build error a long way from its cause. Fetching a Go
module needs BOTH `proxy.golang.org` (serves it) and `sum.golang.org` (verifies
it against the checksum database). Allowing only the first works right up until
something actually has to be verified.

Measured: kindred#2629 moved `pocketbase/go.mod` to `go 1.27` while the builder
image ships Go 1.26, so `GOTOOLCHAIN=auto` correctly downloaded the 1.27
toolchain -- and the CD build died verifying it:

    go: download go1.27.0: golang.org/toolchain@v0.0.1-go1.27.0.linux-amd64:
      verifying module: Get "https://sum.golang.org/lookup/...":
      dial tcp 54.185.253.63:443: connect: connection refused

Both Go images failed to build and main became undeployable. Every one of the
seven cd.yml allowlists had `proxy.golang.org` and none had `sum.golang.org`,
so the same trap was set in six other jobs.
"""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
WORKFLOWS = sorted((REPO_ROOT / ".github/workflows").glob("*.yml"))

PROXY = "proxy.golang.org:443"
SUM = "sum.golang.org:443"


def _allowlist_blocks(text: str) -> list[str]:
    """Each `allowed-endpoints: >` folded block, as raw text.

    Parsing the YAML would collapse the folded scalar into one string and lose
    which block is which; the blocks are what the assertion is about.
    """
    blocks = []
    for m in re.finditer(r"allowed-endpoints:\s*>\n((?:\s+\S+:\d+\n)+)", text):
        blocks.append(m.group(1))
    return blocks


@pytest.mark.parametrize("workflow", WORKFLOWS, ids=lambda p: p.name)
def test_go_proxy_and_checksum_endpoints_are_allowed_together(workflow: Path) -> None:
    text = workflow.read_text()
    for i, block in enumerate(_allowlist_blocks(text)):
        if PROXY in block:
            assert SUM in block, (
                f"{workflow.name} allowlist #{i + 1} permits {PROXY} but not {SUM}; "
                "a Go toolchain or module download will fail verification"
            )


def test_the_image_building_job_allows_both() -> None:
    """Named explicitly: this is the job kindred#2629 actually broke."""
    text = (REPO_ROOT / ".github/workflows/cd.yml").read_text()
    blocks = [b for b in _allowlist_blocks(text) if PROXY in b]
    assert blocks, "no cd.yml allowlist mentions the Go module proxy any more"
    assert all(SUM in b for b in blocks)


# Docker Hub serves some blobs from this S3 bucket instead of its CDN when
# registry-1.docker.io redirects a pull. setup-buildx pulls its BuildKit image
# from Docker Hub, and 8 CD runs in 14 days failed in 'Set up Docker Buildx'
# with `httpReadSeeker ... docker-images-prod.s3...` because the host was
# blocked. It is allowed exactly, and only where setup-buildx runs.
DOCKER_HUB_BLOBS = "docker-images-prod.s3.dualstack.us-east-1.amazonaws.com:443"


def _cd_jobs() -> dict[str, Any]:
    jobs: dict[str, Any] = yaml.safe_load((REPO_ROOT / ".github/workflows/cd.yml").read_text())["jobs"]
    return jobs


def _endpoints(job: dict[str, Any]) -> set[str]:
    harden = [s for s in job["steps"] if s.get("uses", "").startswith("step-security/harden-runner@")]
    assert len(harden) == 1
    # An allowlist means nothing in audit mode, which logs and lets everything out.
    assert harden[0]["with"]["egress-policy"] == "block"
    return set(harden[0]["with"]["allowed-endpoints"].split())


def test_docker_hub_blob_host_allowed_exactly_where_buildx_runs() -> None:
    for name, job in _cd_jobs().items():
        runs_buildx = any(s.get("uses", "").startswith("docker/setup-buildx-action@") for s in job["steps"])
        allowed = _endpoints(job)
        assert (DOCKER_HUB_BLOBS in allowed) == runs_buildx, (
            f"cd.yml {name}: the Docker Hub blob host must be allowed iff the job runs setup-buildx"
        )
        wildcard_aws = [e for e in allowed if e.startswith("*.") and e.partition(":")[0].endswith(".amazonaws.com")]
        assert not wildcard_aws, f"{name}: wildcard AWS endpoint {wildcard_aws}"
