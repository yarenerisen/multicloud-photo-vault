variable "tenant_id" {
  description = "Microsoft Entra External ID tenant id"
  type        = string
  default     = "daa67ebd-0a2f-44f6-b778-d76675ea6cb7"
}

variable "frontend_url" {
  description = "Front-end URL = Cloud Run URL (output api_url of infra/gcp). Empty on the first apply."
  type        = string
  default     = "https://photo-vault-api-cbm5oogusq-ew.a.run.app"
}


variable "authority_type" {
  description = "workforce (login.microsoftonline.com) or ciam (ciamlogin.com sign-up/sign-in)"
  type        = string
  default     = "workforce"

  validation {
    condition     = contains(["workforce", "ciam"], var.authority_type)
    error_message = "authority_type must be workforce or ciam."
  }
}
