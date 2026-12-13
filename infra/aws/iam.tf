# ---------- Role assumed by Cloud Run (Google identity token -> AWS STS, no keys) ----------

resource "aws_iam_role" "cloudrun" {
  name = "${var.name}-cloudrun"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = "accounts.google.com" }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          # azp and sub of the Cloud Run service account's ID token
          "accounts.google.com:aud" = local.gcp.api_service_account_unique_id
          "accounts.google.com:sub" = local.gcp.api_service_account_unique_id
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "cloudrun" {
  role = aws_iam_role.cloudrun.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.photos.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.callback.arn
      },
    ]
  })
}

# ---------- GitHub Actions OIDC ----------

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "github" {
  name = "${var.name}-github"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
        StringLike = {
          # legacy and "immutable subject" (owner@id/repo@id) formats
          "token.actions.githubusercontent.com:sub" = [
            "repo:${var.github_repo}:*",
            "${var.github_oidc_sub_prefix}:*",
          ]
        }
      }
    }]
  })
}

# Terraform creates IAM roles, buckets and Lambda, so CI needs broad rights.
resource "aws_iam_role_policy_attachment" "github_admin" {
  role       = aws_iam_role.github.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
