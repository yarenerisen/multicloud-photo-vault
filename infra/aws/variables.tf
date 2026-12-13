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
