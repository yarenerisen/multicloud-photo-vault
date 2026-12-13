output "photos_bucket" {
  value = aws_s3_bucket.photos.bucket
}

output "github_role_arn" {
  value = aws_iam_role.github.arn
}

output "cloudrun_role_arn" {
  value = aws_iam_role.cloudrun.arn
}
