variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "name" {
  description = "Prefix shared with infra/gcp (it builds the role ARN and bucket name from it)"
  type        = string
  default     = "photo-vault-48213"
}

variable "github_repo" {
  type    = string
  default = "yarenerisen/multicloud-photo-vault"
}

variable "github_oidc_sub_prefix" {
  description = "Immutable OIDC subject prefix (gh api repos/OWNER/REPO/actions/oidc/customization/sub)"
  type        = string
  default     = "repo:yarenerisen@97877686/multicloud-photo-vault@1494491679"
}
