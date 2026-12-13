# Google Cloud: API + front end on Cloud Run, Firestore database, Artifact Registry,
# GitHub Actions access through Workload Identity Federation.

terraform {
  required_version = ">= 1.10"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }

  backend "gcs" {
    bucket = "photo-vault-48213-tfstate"
    prefix = "gcp"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

data "google_project" "this" {}

data "terraform_remote_state" "entra" {
  backend = "gcs"
  config = {
    bucket = "photo-vault-48213-tfstate"
    prefix = "entra"
  }
}

locals {
  services = [
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "firestore.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
  ]

  # Names of AWS resources created by infra/aws (fixed names break the cross-stack cycle).
  aws_cloudrun_role_arn = "arn:aws:iam::${var.aws_account_id}:role/${var.name}-cloudrun"
  photos_bucket         = "${var.name}-photos"
  callback_secret_name  = "${var.name}/callback-secret"

  entra = data.terraform_remote_state.entra.outputs
}

resource "google_project_service" "services" {
  for_each           = toset(local.services)
  service            = each.value
  disable_on_destroy = false
}

# ---------- Firestore ----------

resource "google_firestore_database" "default" {
  name                    = "(default)"
  location_id             = var.region
  type                    = "FIRESTORE_NATIVE"
  deletion_policy         = "DELETE"
  delete_protection_state = "DELETE_PROTECTION_DISABLED"

  depends_on = [google_project_service.services]
}

# ---------- Artifact Registry ----------

resource "google_artifact_registry_repository" "images" {
  repository_id = "photo-vault"
  location      = var.region
  format        = "DOCKER"

  # Stay inside the 0.5 GB free storage.
  cleanup_policy_dry_run = false
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 3
    }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      older_than = "86400s"
    }
  }

  depends_on = [google_project_service.services]
}

# ---------- Cloud Run API ----------

resource "google_service_account" "api" {
  account_id   = "photo-vault-api"
  display_name = "Photo Vault API (Cloud Run)"
}

resource "google_project_iam_member" "api_firestore" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.api.email}"
}

resource "google_cloud_run_v2_service" "api" {
  name                = "photo-vault-api"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.api.email

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    containers {
      # Placeholder; the deploy workflow replaces it with the real image.
      image = "us-docker.pkg.dev/cloudrun/container/hello"

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle = true
      }

      env {
        name  = "AWS_REGION"
        value = var.aws_region
      }
      env {
        name  = "AWS_ROLE_ARN"
        value = local.aws_cloudrun_role_arn
      }
      env {
        name  = "PHOTOS_BUCKET"
        value = local.photos_bucket
      }
      env {
        name  = "CALLBACK_SECRET_NAME"
        value = local.callback_secret_name
      }
      env {
        name  = "ENTRA_TENANT_ID"
        value = local.entra.tenant_id
      }
      env {
        name  = "ENTRA_CLIENT_ID"
        value = local.entra.client_id
      }
      env {
        name  = "ENTRA_AUTHORITY"
        value = local.entra.authority
      }
      env {
        name  = "GA_MEASUREMENT_ID"
        value = var.ga_measurement_id
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [google_project_service.services]
}

# Public: serves the front end; API routes check the Entra token themselves.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.api.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ---------- GitHub Actions (OIDC -> Workload Identity Federation) ----------

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.services]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }
  attribute_condition = "assertion.repository == \"${var.github_repo}\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "github" {
  account_id   = "github-deployer"
  display_name = "GitHub Actions deployer"
}

# Terraform manages IAM, APIs and Cloud Run, so the deployer needs owner.
resource "google_project_iam_member" "github_owner" {
  project = var.project_id
  role    = "roles/owner"
  member  = "serviceAccount:${google_service_account.github.email}"
}

resource "google_service_account_iam_member" "github_wif" {
  service_account_id = google_service_account.github.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repo}"
}
