#!/usr/bin/env bash
# Gọi thử cổng MoMo sandbox bằng mã MOMO_* trong .env. Chỉ tạo link thanh toán thử 10.000đ, không đụng tới đơn hàng.
# Cách dùng: bash scripts/check-momo.sh
set -euo pipefail
cd "$(dirname "$0")/.."

get() { sed -n "s/^$1=//p" .env | tail -n1 | tr -d "\"'\r"; }
PARTNER="$(get MOMO_PARTNER_CODE)"
ACCESS="$(get MOMO_ACCESS_KEY)"
SECRET="$(get MOMO_SECRET_KEY)"
URL="$(get MOMO_CREATE_URL)"
TYPE="$(get MOMO_REQUEST_TYPE)"
URL="${URL:-https://test-payment.momo.vn/v2/gateway/api/create}"
TYPE="${TYPE:-payWithMethod}"
if [ -z "$PARTNER" ] || [ -z "$ACCESS" ] || [ -z "$SECRET" ]; then
  echo "❌ Chưa điền đủ MOMO_PARTNER_CODE, MOMO_ACCESS_KEY, MOMO_SECRET_KEY trong .env"; exit 1
fi

ID="check-$(date +%s)"
BACK="https://example.com/momo"
RAW="accessKey=$ACCESS&amount=10000&extraData=&ipnUrl=$BACK&orderId=$ID&orderInfo=Kiem tra MoMo&partnerCode=$PARTNER&redirectUrl=$BACK&requestId=$ID&requestType=$TYPE"
SIGN="$(printf '%s' "$RAW" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.*= *//')"
BODY="{\"partnerCode\":\"$PARTNER\",\"requestId\":\"$ID\",\"amount\":10000,\"orderId\":\"$ID\",\"orderInfo\":\"Kiem tra MoMo\",\"redirectUrl\":\"$BACK\",\"ipnUrl\":\"$BACK\",\"requestType\":\"$TYPE\",\"extraData\":\"\",\"autoCapture\":true,\"lang\":\"vi\",\"signature\":\"$SIGN\"}"

RESULT="$(curl -sS -m 30 -w '\nHTTP %{http_code}' -H 'Content-Type: application/json' -d "$BODY" "$URL")"
echo "$RESULT"
if grep -Eq '"resultCode": *0[,}]' <<<"$RESULT"; then
  echo "✅ MoMo nhận mã. Có thể khởi động lại payment-service."
else
  echo "❌ MoMo chưa nhận. Gửi lại phần kết quả ở trên để kiểm tra."; exit 1
fi
