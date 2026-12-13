# ---------- Private photo bucket ----------

resource "aws_s3_bucket" "photos" {
  bucket        = "${var.name}-photos"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "photos" {
  bucket                  = aws_s3_bucket.photos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# The browser uploads with a presigned PUT URL from the API.
resource "aws_s3_bucket_cors_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  cors_rule {
    allowed_methods = ["PUT", "GET"]
    allowed_origins = [local.gcp.api_url, "http://localhost:5173"] # front end is served by Cloud Run
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

# ---------- Shared secret used by Lambda -> Cloud Run callback ----------

resource "random_password" "callback" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "callback" {
  name                    = "${var.name}/callback-secret"
  description             = "Shared secret: thumbnail Lambda -> Cloud Run /internal/processed"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "callback" {
  secret_id     = aws_secretsmanager_secret.callback.id
  secret_string = random_password.callback.result
}
