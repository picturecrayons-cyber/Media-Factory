#!/usr/bin/env python3
"""Read-only Pranayam OCI object HEAD verification using GitHub OIDC -> OCI RPST."""
import base64
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import oci
import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

REGION = os.environ.get("OCI_REGION", "ap-mumbai-1")
NAMESPACE = os.environ.get("OCI_NAMESPACE", "")
BUCKET = os.environ.get("OCI_BUCKET_NAME", "bucket-20260526-1544")
DOMAIN_URL = os.environ["OCI_WIF_DOMAIN_URL"].rstrip("/")
CLIENT_ID = os.environ["OCI_WIF_CLIENT_ID"]
CLIENT_SECRET = os.environ["OCI_WIF_CLIENT_SECRET"]
AUDIENCE = os.environ.get("OCI_WIF_AUDIENCE", "github-actions")
RESOURCE_TYPE = os.environ.get("OCI_WIF_RESOURCE_TYPE", "githubactions")
TITLE_ID = "f15e0a5385aaf8365f6ad730de747da0"
MANIFEST_PATH = Path("scripts/pranayam-oci-candidates.json")


def get_github_oidc_token():
    request_url = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL")
    request_token = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not request_url or not request_token:
        raise RuntimeError("GitHub OIDC token endpoint is unavailable; check id-token: write.")
    response = requests.get(
        request_url,
        headers={"Authorization": f"Bearer {request_token}"},
        params={"audience": AUDIENCE},
        timeout=20,
    )
    response.raise_for_status()
    token = response.json().get("value")
    if not token:
        raise RuntimeError("GitHub did not return an OIDC token.")
    return token


def exchange_for_rpst(jwt):
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    public_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    public_key = public_pem.replace("-----BEGIN PUBLIC KEY-----", "").replace("-----END PUBLIC KEY-----", "").replace("\n", "")
    basic = base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()
    response = requests.post(
        f"{DOMAIN_URL}/oauth2/v1/token",
        headers={
            "Authorization": f"Basic {basic}",
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
        },
        data={
            "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
            "requested_token_type": "urn:oci:token-type:oci-rpst",
            "subject_token_type": "jwt",
            "subject_token": jwt,
            "public_key": public_key,
            "res_type": RESOURCE_TYPE,
            "rpst_exp": "20",
        },
        timeout=30,
    )
    if not response.ok:
        # Do not print response body; it may contain identity-provider details.
        raise RuntimeError(f"OCI token exchange rejected the workload (HTTP {response.status_code}).")
    payload = response.json()
    token = payload.get("token")
    if not token:
        raise RuntimeError("OCI token exchange response did not contain an RPST.")
    return token, private_pem


def load_candidates():
    candidates = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    if not isinstance(candidates, list) or not 1 <= len(candidates) <= 12:
        raise RuntimeError("Candidate manifest must contain between 1 and 12 entries.")
    for item in candidates:
        key = item.get("objectKey", "")
        if not key.startswith("bridge/") or f"/{TITLE_ID}/" not in key:
            raise RuntimeError("Candidate manifest contains an out-of-scope object key.")
        size = item.get("expectedBytes")
        if size is not None and (not isinstance(size, int) or size < 0):
            raise RuntimeError("expectedBytes must be a non-negative integer or null.")
    return candidates


def main():
    if not NAMESPACE:
        raise RuntimeError("Missing OCI_NAMESPACE.")
    candidates = load_candidates()
    rpst, private_pem = exchange_for_rpst(get_github_oidc_token())
    signer = oci.auth.signers.EphemeralResourcePrincipalSigner(
        session_token=rpst,
        private_key=private_pem,
        region=REGION,
    )
    client = oci.object_storage.ObjectStorageClient({"region": REGION}, signer=signer)
    results = []
    for item in candidates:
        try:
            response = client.head_object(
                namespace_name=NAMESPACE,
                bucket_name=BUCKET,
                object_name=item["objectKey"],
            )
            headers = {str(k).lower(): str(v) for k, v in response.headers.items()}
            actual_size = int(headers["content-length"]) if headers.get("content-length", "").isdigit() else None
            expected_size = item.get("expectedBytes")
            size_matches = None if expected_size is None else actual_size == expected_size
            results.append({
                "assetId": item["assetId"],
                "kind": item["kind"],
                "status": "MISMATCH" if size_matches is False else "OBJECT_READABLE",
                "httpStatus": response.status,
                "expectedBytes": expected_size,
                "actualBytes": actual_size,
                "sizeMatches": size_matches,
                "etagPresent": bool(headers.get("etag")),
                "note": "ETag is not treated as SHA-256; HEAD only, no media body downloaded.",
            })
        except oci.exceptions.ServiceError as exc:
            status = "NOT_FOUND" if exc.status == 404 else "ACCESS_DENIED" if exc.status == 403 else "OCI_ERROR"
            results.append({
                "assetId": item["assetId"],
                "kind": item["kind"],
                "status": status,
                "httpStatus": exc.status,
            })
        except Exception as exc:
            results.append({
                "assetId": item["assetId"],
                "kind": item["kind"],
                "status": "REQUEST_FAILED",
                "errorType": type(exc).__name__,
            })
    report = {
        "reportType": "PRANAYAM_PRODUCTION_OCI_HEAD_VERIFICATION_WIF",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "titleId": TITLE_ID,
        "region": REGION,
        "bucket": BUCKET,
        "authentication": "GitHub OIDC -> OCI RPST (ephemeral proof-of-possession key)",
        "operations": ["HEAD object"],
        "productionWrites": 0,
        "mediaDownloads": 0,
        "copies": 0,
        "results": results,
        "summary": {
            "candidates": len(results),
            "readable": sum(x["status"] == "OBJECT_READABLE" for x in results),
            "mismatches": sum(x["status"] == "MISMATCH" for x in results),
            "notFound": sum(x["status"] == "NOT_FOUND" for x in results),
            "accessDenied": sum(x["status"] == "ACCESS_DENIED" for x in results),
            "failed": sum(x["status"] in ("REQUEST_FAILED", "OCI_ERROR") for x in results),
        },
    }
    Path("pranayam-oci-head-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    os.chmod("pranayam-oci-head-report.json", 0o600)
    print(json.dumps(report, indent=2))
    if report["summary"]["failed"] or report["summary"]["accessDenied"] or report["summary"]["notFound"] or report["summary"]["mismatches"]:
        sys.exit(2)


if __name__ == "__main__":
    main()
