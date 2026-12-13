# Thumbnail function: triggered by S3 ObjectCreated on uploads/ (event, not HTTP).
# Run `npm ci --omit=dev` in functions/thumbnail before plan/apply.

data "archive_file" "thumbnail" {
  type        = "zip"
  source_dir  = "${path.module}/../../functions/thumbnail"
  output_path = "${path.module}/.build/thumbnail.zip"
  excludes    = ["package-lock.json", "test"]
}

resource "aws_iam_role" "thumbnail" {
  name = "${var.name}-thumbnail"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "thumbnail_logs" {
  role       = aws_iam_role.thumbnail.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "thumbnail" {
  role = aws_iam_role.thumbnail.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.photos.arn}/uploads/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.photos.arn}/thumbnails/*"
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.callback.arn
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "thumbnail" {
  name              = "/aws/lambda/${var.name}-thumbnail"
  retention_in_days = 7
}

resource "aws_lambda_function" "thumbnail" {
  function_name    = "${var.name}-thumbnail"
  role             = aws_iam_role.thumbnail.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.thumbnail.output_path
  source_code_hash = data.archive_file.thumbnail.output_base64sha256
  memory_size      = 1024
  timeout          = 30

  environment {
    variables = {
      API_URL              = local.gcp.api_url
      CALLBACK_SECRET_NAME = aws_secretsmanager_secret.callback.name
    }
  }

  depends_on = [aws_cloudwatch_log_group.thumbnail, aws_iam_role_policy_attachment.thumbnail_logs]
}

resource "aws_lambda_permission" "s3" {
  statement_id  = "AllowS3Invoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.thumbnail.function_name
  principal     = "s3.amazonaws.com"
  source_arn    = aws_s3_bucket.photos.arn
}

resource "aws_s3_bucket_notification" "photos" {
  bucket = aws_s3_bucket.photos.id

  lambda_function {
    lambda_function_arn = aws_lambda_function.thumbnail.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "uploads/"
  }

  depends_on = [aws_lambda_permission.s3]
}
