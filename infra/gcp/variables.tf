variable "project_id" {
  type    = string
  default = "photo-vault-48213"
}

variable "region" {
  type    = string
  default = "europe-west1"
}

variable "name" {
  description = "Prefix shared with infra/aws resource names"
  type        = string
  default     = "photo-vault-48213"
}

variable "aws_account_id" {
  type    = string
  default = "582955327545"
}

variable "aws_region" {
  type    = string
  default = "eu-central-1"
}

variable "github_repo" {
  type    = string
  default = "yarenerisen/multicloud-photo-vault"
}

variable "ga_measurement_id" {
  description = "Google Analytics 4 measurement id (G-...), public value"
  type        = string
  default     = ""
}
