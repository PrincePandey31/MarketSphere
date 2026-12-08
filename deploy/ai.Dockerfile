FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
RUN useradd --create-home --uid 10001 appuser
COPY services/marketplace-ai/requirements.txt .
RUN pip install --only-binary=:all: -r requirements.txt
COPY --chown=appuser:appuser services/marketplace-ai/app ./app
COPY --chown=appuser:appuser services/marketplace-ai/samples ./samples
USER appuser
EXPOSE 8010
CMD ["python","-m","uvicorn","app.main:app","--host","0.0.0.0","--port","8010"]
