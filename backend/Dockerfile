FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
# Run as a non-root user (small security win, and Aikido checks for it)
RUN useradd --create-home appuser
USER appuser
# Cloud Run tells the container which port to listen on via $PORT
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
