output "api_url" {
  description = "Also the front-end URL (Cloud Run serves both)"
  value       = google_cloud_run_v2_service.api.uri
}

output "api_service_account_unique_id" {
  description = "Trusted by the AWS role that Cloud Run assumes"
  value       = google_service_account.api.unique_id
}

output "artifact_repo" {
  value = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}

output "github_wif_provider" {
  value = google_iam_workload_identity_pool_provider.github.name
}

output "github_service_account" {
  value = google_service_account.github.email
}

# Re-exported for the front-end build.
output "entra_client_id" {
  value = local.entra.client_id
}

output "entra_authority" {
  value = local.entra.authority
}

output "entra_tenant_id" {
  value = local.entra.tenant_id
}

output "entra_api_scope" {
  value = local.entra.api_scope
}
