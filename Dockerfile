FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements-server.txt ./
RUN pip install --no-cache-dir -r requirements-server.txt && mkdir /data && chown 10001:10001 /data
COPY server.py access_board.py ./
COPY web/ web/
USER 10001:10001
EXPOSE 8765
CMD ["python","server.py","--host","0.0.0.0","--port","8765","--data","/data"]
