output "tenant_id" {
  value = var.tenant_id
}

output "client_id" {
  value = azuread_application.photo_vault.client_id
}

output "authority" {
  value = local.authority
}

output "api_scope" {
  value = "api://${azuread_application.photo_vault.client_id}/access_as_user"
}

output "redirect_uris" {
  value = local.redirect_uris
}
