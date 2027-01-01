# A2A v1.0.1 verification matrix

Octop advertises protocol `1.0`. This matrix covers the 18 untested and 9
manual requirements of the [pinned TCK](https://github.com/a2aproject/a2a-tck/tree/5e6f37c2d38eb3d7684686243c34d365c83df49b)
against the [v1.0.1 specification](https://github.com/a2aproject/A2A/tree/3303592588e388e62e0f69f701af531d2f4e3991/specification).
The TCK groups test cases by requirement. Its baseline has 100 passed,
6 skipped, 9 manual and 18 untested requirements. The automated score is
100 / (100 + 18) = **84.7%**. Local checks are reported separately.
A skipped TCK test and a skipped requirement are different counts.

## Reproduce

Run from the project root. The tests use ephemeral loopback ports, generated
certificates and a deterministic Octop gateway. They need no provider token.
Supply the unmodified TCK JSON for the second command. It checks requirement
IDs, levels, original classifications and the matching JUnit cases. A change
in the TCK coverage or a missing, skipped or failing local case requires review.

```sh
uv run pytest tests/unit/a2a -q --junitxml=build/a2a/independent/pytest.xml
uv run python scripts/a2a_conformance.py build/a2a/full/tck/full.json build/a2a/independent/pytest.xml > build/a2a/independent/matrix.json
```

The resulting JSON lists every TCK requirement, with a separate local result
for each row below. Use the case names in [transport tests](../../tests/unit/a2a/test_conformance.py),
[signing tests](../../tests/unit/a2a/test_signing.py),
[expert and team tests](../../tests/unit/a2a/test_experts.py) and
[interoperability tests](../../tests/unit/a2a/test_interop.py) to reproduce a
single observation with `uv run pytest tests/unit/a2a -k TEST_NAME -q`.
Use the full suite for the report.

| Requirement | Level | TCK | Independent observation | Pytest cases |
|---|---|---|---|---|
| CARD-CLIENT-001 | MUST | MANUAL | Inspect all 11 requests per binding with and without a tenant. An override cannot replace the selected tenant. | `test_tenant_and_version_from_selected_interface` |
| CARD-SIGN-001 | MUST | MANUAL | Verify detached JWS against independently serialized public and extended JSON. Preserve Bearer map entries, Unicode, required defaults and explicit optional false. | `test_published_card_jcs`, `test_card_defaults_and_excluded_signatures` |
| CARD-SIGN-002 | MUST | MANUAL | Add a prior signature, then verify the next one against a document excluding the entire signatures field. | `test_card_defaults_and_excluded_signatures` |
| CARD-SIGN-003 | MUST | MANUAL | Decode the protected header and check ES256, a nonempty key ID and JOSE type. | `test_published_card_jcs` |
| CARD-SIGN-004 | MUST | MANUAL | Reject expired and future certificates, withdrawn pins and signatures under the previous key after replacement. | `test_expired_or_future_pin`, `test_revoked_and_rotated_pins` |
| AUTH-TLS-001 | MUST | MANUAL | Negotiate TLS on both listeners and exercise every operation over encrypted connections. Check that remote plain HTTP URLs are rejected. | `test_tls_and_trust`, `test_binding_operations`, `test_peer_url` |
| AUTH-TLS-002 | SHOULD | MANUAL | Check TLS 1.2 or 1.3, AEAD cipher and at least 128 bits on both listeners. | `test_tls_and_trust` |
| AUTH-SERVER-001 | SHOULD | MANUAL | Use a trusted local CA, reject an untrusted HTTPS certificate and a gRPC hostname mismatch. | `test_tls_and_trust`, `test_binding_operations` |
| AUTH-SERVER-002 | MUST | NOT TESTED | Deny missing and wrong Bearer credentials for all 33 operation and binding combinations on each of three roles. Discovery is public. | `test_authentication_and_owner_on_every_operation` |
| AUTH-INTASK-001 | MUST | NOT TESTED | Observe a task and correlate the approval request and subsequent messages with its ID. | `test_authorization_stream` |
| AUTH-INTASK-002 | MUST | NOT TESTED | Require AUTH_REQUIRED for a pending owner approval, including repeated requests. | `test_authorization_stream`, `test_out_of_band_approval` |
| AUTH-INTASK-003 | MUST | NOT TESTED | Check that the status message directs the user to Octop without exposing private tool arguments. | `test_authorization_stream` |
| AUTH-INTASK-004 | MUST | NOT TESTED | A message cannot grant approval. Only the separate owner approval state releases the pending tool. | `test_out_of_band_approval`, `test_reject_untrusted_inputs_and_owner_change` |
| AUTH-INTASK-005 | SHOULD | NOT TESTED | Keep the original stream through the prompt, follow-up, artifact and terminal event on each binding. | `test_authorization_stream` |
| AUTH-INTASK-006 | SHOULD | NOT TESTED | Direct a follow-up to a pending task and resume that same task after the owner decision. | `test_authorization_stream`, `test_out_of_band_approval` |
| AUTH-SCOPE-001 | MUST | NOT TESTED | Transfer each role to a different owner and retry all 33 combinations with the previously valid token. | `test_authentication_and_owner_on_every_operation` |
| AUTH-SCOPE-002 | MUST | NOT TESTED | Use the same context label on two owners' listeners. Check independent threads, task lists, cancellation and callback scope. | `test_owner_isolation`, `test_webhook_authentication_and_task_scope` |
| AUTH-SCOPE-003 | MUST | NOT TESTED | Compare responses for a foreign ID and a random unknown ID across lookup, cancellation, subscription and callback operations. | `test_owner_isolation` |
| VER-CLIENT-001 | MUST | NOT TESTED | Inspect version 1.0 on discovery, operation headers and gRPC metadata. | `test_tenant_and_version_from_selected_interface` |
| VER-SERVER-001 | MUST | NOT TESTED | Distinguish a valid version with a missing task from an absent, malformed or unsupported version on each binding. | `test_version_and_error_equivalence` |
| VER-CLIENT-002 | MUST | NOT TESTED | Select a 1.0.7 interface, send 1.0, accept 1.0.9, advertise 1.0, reject a different major or minor. | `test_tenant_and_version_from_selected_interface`, `test_version_and_error_equivalence`, `test_binding_operations` |
| BIND-CUSTOM-002 | MUST | MANUAL | N/A. Only standard bindings are advertised. If a custom binding is introduced, review URI changes across breaking revisions. | `test_binding_operations` |
| BIND-EQUIV-001 | MUST | NOT TESTED | Exercise all 11 operations, including streaming, push configuration and the extended card, over each binding. | `test_binding_operations` |
| BIND-EQUIV-002 | MUST | NOT TESTED | Apply the same task, artifact, pagination, subscription, cancellation and callback assertions on every binding. Also switch bindings mid-task. | `test_binding_operations`, `test_cross_binding_lifecycle` |
| BIND-EQUIV-003 | MUST | NOT TESTED | Compare native JSON-RPC, HTTP and gRPC codes for missing tasks, version errors and authentication failures. | `test_version_and_error_equivalence`, `test_authentication_and_owner_on_every_operation` |
| BIND-EQUIV-004 | MUST | NOT TESTED | Match the declared Bearer requirement to positive and negative calls using each transport. | `test_binding_operations`, `test_authentication_and_owner_on_every_operation` |
| GRPC-SVC-003 | MUST | NOT TESTED | Observe HTTP/2 via ALPN h2 on the TLS channel and perform real gRPC calls. | `test_tls_and_trust`, `test_binding_operations` |

## Octop-specific checks

Run `uv run pytest tests/unit/a2a/test_experts.py -q` for listener ownership,
role changes, signed skill discovery, metadata isolation, asynchronous
fan-out, member approvals, revocation, cancellation and failure handling.
The team tests run the harness inbox with deterministic member and host
callbacks. A dispatch notice must never close a task while a room job is
still queued, running or preparing the host reply.

The TLS operation and authorization tests use all three roles and all three
bindings. This gives 99 positive combinations of role, binding and operation.
The operation tests use a deterministic gateway. For an end-to-end check,
configure an independent peer using the [CLI instructions](../cli.md#delegate-from-an-octop-agent),
publish each role in turn, send a streaming task, and compare the terminal
event to GetTask over another binding. Verify the peer received a request.
For a team, verify that the assigned member contacted the peer and the host
returned a summary. For a managed expert, send a second task with the first
context ID and confirm the runner retained its session.

## What these results establish

- Each listener represents one expert and one trusted caller. Everyone with
  its Bearer token shares the same scope. Issue distinct tokens on separate
  listeners for independent principals. Tasks and callback configurations
  are held in memory for the lifetime of the listener.
- The gateway fixture simulates the owner decision. A continuation message
  is required after approval. These checks do not authorize a real external
  account or exercise a third-party identity provider.
- TLS observations apply to the direct loopback TLS configuration. Before
  deployment, repeat certificate, hostname, HTTP/2 and cipher checks at the
  public endpoint and confirm that any proxy preserves authentication,
  version headers and streaming. Plain HTTP is for local development only.
- Signature checks use an operator-managed ES256 key or certificate pin.
  A removed or replaced pin is withdrawn on the next verification. A raw
  key has no validity dates. Operators must track revocations and update the
  file. Online CRL and OCSP checks are outside this trust model.
- The Python SDK 1.4.1 signing helper drops empty nested objects such as the
  Bearer scope value. Octop uses RFC 8785 on the protobuf JSON with that
  map entry preserved. A peer using the older helper can disagree about
  the signed bytes. Use the published JSON for interoperability checks.
