FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg nodejs npm && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

RUN cd /app/ops-hub && npm ci --omit=dev

ENV PORT=7860
EXPOSE 7860

CMD ["/app/start.sh"]
