# AWS: private photo bucket, thumbnail Lambda (S3 event), Secrets Manager,
# IAM role for Cloud Run, GitHub Actions OIDC role.

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  backend "s3" {
    bucket       = "photo-vault-48213-tfstate"
    key          = "aws/terraform.tfstate"
    region       = "us-east-1" # state bucket only; resources are in var.region
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      project = "photo-vault"
    }
  }
}

data "aws_caller_identity" "current" {}

data "terraform_remote_state" "gcp" {
  backend = "gcs"
  config = {
    bucket = "photo-vault-48213-tfstate"
    prefix = "gcp"
  }
}

locals {
  gcp = data.terraform_remote_state.gcp.outputs
}
