# Microsoft Entra External ID: app registration for the SPA + API.
# Applied locally (az login --tenant ... --allow-no-subscriptions), not from CI. See README.

terraform {
  required_version = ">= 1.10"

  required_providers {
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  backend "gcs" {
    bucket = "photo-vault-48213-tfstate"
    prefix = "entra"
  }
}

provider "azuread" {
  tenant_id = var.tenant_id
}

data "azuread_client_config" "current" {}

data "azuread_domains" "initial" {
  only_initial = true
}

data "azuread_application_published_app_ids" "well_known" {}

data "azuread_service_principal" "msgraph" {
  client_id = data.azuread_application_published_app_ids.well_known.result["MicrosoftGraph"]
}

locals {
  # e.g. "photovault" from "photovault.onmicrosoft.com"
  tenant_subdomain = split(".", data.azuread_domains.initial.domains[0].domain_name)[0]

  # Tenant-specific authority. "workforce" = login.microsoftonline.com (members of the tenant sign in;
  # no self-service sign-up). "ciam" = <tenant>.ciamlogin.com (customer sign-up/sign-in user flow).
  # We use "workforce" because Microsoft blocked self-service sign-up from our IP addresses.
  authority = (var.authority_type == "ciam"
    ? "https://${local.tenant_subdomain}.ciamlogin.com/${var.tenant_id}"
  : "https://login.microsoftonline.com/${var.tenant_id}")

  redirect_uris = compact([
    "http://localhost:5173/",
    var.frontend_url == "" ? "" : "${trimsuffix(var.frontend_url, "/")}/",
  ])

  graph_scopes = ["openid", "profile", "offline_access"]
}

resource "random_uuid" "access_as_user" {}

resource "azuread_application" "photo_vault" {
  display_name     = "photo-vault"
  sign_in_audience = "AzureADMyOrg"
  owners           = [data.azuread_client_config.current.object_id]

  api {
    requested_access_token_version = 2

    oauth2_permission_scope {
      id                         = random_uuid.access_as_user.result
      value                      = "access_as_user"
      type                       = "User"
      enabled                    = true
      admin_consent_display_name = "Access Photo Vault API"
      admin_consent_description  = "Allows the app to call the Photo Vault API as the signed-in user."
      user_consent_display_name  = "Access Photo Vault API"
      user_consent_description   = "Allows the app to call the Photo Vault API on your behalf."
    }
  }

  single_page_application {
    redirect_uris = local.redirect_uris
  }

  required_resource_access {
    resource_app_id = data.azuread_application_published_app_ids.well_known.result["MicrosoftGraph"]

    dynamic "resource_access" {
      for_each = local.graph_scopes
      content {
        id   = data.azuread_service_principal.msgraph.oauth2_permission_scope_ids[resource_access.value]
        type = "Scope"
      }
    }
  }

  lifecycle {
    # identifier_uris is managed by azuread_application_identifier_uri below
    ignore_changes = [identifier_uris]
  }
}

resource "azuread_application_identifier_uri" "api" {
  application_id = azuread_application.photo_vault.id
  identifier_uri = "api://${azuread_application.photo_vault.client_id}"
}

resource "azuread_service_principal" "photo_vault" {
  client_id = azuread_application.photo_vault.client_id
  owners    = [data.azuread_client_config.current.object_id]
}

# Admin consent, so users are not asked to consent on first sign-in.
resource "azuread_service_principal_delegated_permission_grant" "graph" {
  service_principal_object_id          = azuread_service_principal.photo_vault.object_id
  resource_service_principal_object_id = data.azuread_service_principal.msgraph.object_id
  claim_values                         = local.graph_scopes
}

resource "azuread_service_principal_delegated_permission_grant" "self" {
  service_principal_object_id          = azuread_service_principal.photo_vault.object_id
  resource_service_principal_object_id = azuread_service_principal.photo_vault.object_id
  claim_values                         = ["access_as_user"]
}
