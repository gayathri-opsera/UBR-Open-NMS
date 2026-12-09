#!/bin/bash
# UBR Open NMS Deployment Script for qa-lab-02 VM
# VM IP: 10.0.150.127

set -e  # Exit on any error

echo "=================================================="
echo "UBR Open NMS Deployment - New VM"
echo "VM IP: 10.0.150.127"
echo "=================================================="

# Ensure we're in the right directory
cd ~/ubrnms/UBR-Open-NMS || { echo "Error: UBR-Open-NMS directory not found"; exit 1; }

export VM_IP=10.0.150.127
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml

echo ""
echo "Step 3: Building Docker images (this takes 10-15 minutes)..."
echo "Building backend services..."

# Build backend services one by one to avoid command parsing issues
/usr/bin/docker compose -f docker-compose.dev.yml build auth-service
/usr/bin/docker compose -f docker-compose.dev.yml build alarm-service
/usr/bin/docker compose -f docker-compose.dev.yml build inventory-service
/usr/bin/docker compose -f docker-compose.dev.yml build discovery-service
/usr/bin/docker compose -f docker-compose.dev.yml build event-collector
/usr/bin/docker compose -f docker-compose.dev.yml build config-service
/usr/bin/docker compose -f docker-compose.dev.yml build topology-service
/usr/bin/docker compose -f docker-compose.dev.yml build kpi-aggregation-service
/usr/bin/docker compose -f docker-compose.dev.yml build kpi-query-service
/usr/bin/docker compose -f docker-compose.dev.yml build diagnostics-service
/usr/bin/docker compose -f docker-compose.dev.yml build health-monitor
/usr/bin/docker compose -f docker-compose.dev.yml build report-service
/usr/bin/docker compose -f docker-compose.dev.yml build notification-service
/usr/bin/docker compose -f docker-compose.dev.yml build audit-service
/usr/bin/docker compose -f docker-compose.dev.yml build api-gateway

echo ""
echo "Building frontend with VM IP: http://$VM_IP:3100..."
/usr/bin/docker compose -f docker-compose.dev.yml build --build-arg VITE_API_BASE_URL=http://$VM_IP:3100 frontend

echo ""
echo "Step 3 Complete! Verifying images..."
docker images | grep ubr-open-nms

echo ""
echo "Step 4: Retagging images for k3s..."
docker tag ubr-open-nms-auth-service:latest ubrnms/auth-service:latest
docker tag ubr-open-nms-alarm-service:latest ubrnms/alarm-service:latest
docker tag ubr-open-nms-inventory-service:latest ubrnms/inventory-service:latest
docker tag ubr-open-nms-discovery-service:latest ubrnms/discovery-service:latest
docker tag ubr-open-nms-event-collector:latest ubrnms/event-collector:latest
docker tag ubr-open-nms-config-service:latest ubrnms/config-management-service:latest
docker tag ubr-open-nms-topology-service:latest ubrnms/topology-service:latest
docker tag ubr-open-nms-kpi-aggregation-service:latest ubrnms/kpi-aggregation-service:latest
docker tag ubr-open-nms-kpi-query-service:latest ubrnms/kpi-query-service:latest
docker tag ubr-open-nms-diagnostics-service:latest ubrnms/diagnostics-service:latest
docker tag ubr-open-nms-health-monitor:latest ubrnms/health-monitor:latest
docker tag ubr-open-nms-report-service:latest ubrnms/report-service:latest
docker tag ubr-open-nms-notification-service:latest ubrnms/notification-service:latest
docker tag ubr-open-nms-audit-service:latest ubrnms/audit-service:latest
docker tag ubr-open-nms-api-gateway:latest ubrnms/api-gateway:latest
docker tag ubr-open-nms-frontend:latest ubrnms/frontend:latest

echo ""
echo "Step 4: Importing images into k3s containerd (this takes 3-5 minutes)..."
for img in auth-service alarm-service inventory-service kpi-aggregation-service kpi-query-service diagnostics-service report-service config-management-service topology-service notification-service audit-service event-collector discovery-service api-gateway health-monitor frontend; do
  echo "Importing $img..."
  docker save "ubrnms/${img}:latest" | sudo k3s ctr images import -
done

echo ""
echo "Step 4b: Setting up Kubernetes namespaces and infrastructure..."
kubectl apply -f helm-charts/namespaces.yaml

echo ""
echo "Deploying infrastructure (MongoDB, Redis, Kafka)..."
kubectl apply -f dev/k8s-local/infra.yaml

echo ""
echo "Waiting for infrastructure to be ready (may take 2-3 minutes)..."
kubectl wait --for=condition=ready pod -l app=mongo -n ubr-data --timeout=300s || echo "Mongo pod not ready yet, continuing..."
kubectl wait --for=condition=ready pod -l app=redis -n ubr-data --timeout=300s || echo "Redis pod not ready yet, continuing..."
kubectl wait --for=condition=ready pod -l app=kafka -n ubr-data --timeout=300s || echo "Kafka pod not ready yet, continuing..."

sleep 10
kubectl get pods -n ubr-data

echo ""
echo "Step 4b: Updating Helm dependencies..."
cd helm-charts

for d in alarm-service api-gateway audit-service auth-service config-management-service diagnostics-service discovery-service event-collector health-monitor inventory-service kpi-aggregation-service kpi-collector kpi-query-service notification-service report-service topology-service frontend; do
  echo "Updating $d..."
  (cd "$d" && helm dependency update . 2>/dev/null || echo "No dependencies for $d")
done

echo "Updating ubrnms chart..."
(cd ubrnms && helm dependency update .)

echo ""
echo "Step 5: Deploying UBR NMS with Helm..."
cd ubrnms
helm install ubrnms . -n ubr-platform \
  -f values-dev.yaml \
  -f ../../dev/k8s-local/values-kind.yaml \
  --set 'event-collector.probes.readiness.path=/healthz' \
  --set 'event-collector.probes.liveness.path=/healthz'

echo ""
echo "Waiting for pods to start (this may take 3-5 minutes)..."
echo "Checking pod status in 60 seconds..."
sleep 60

kubectl get pods -n ubr-platform -n ubr-ingress -n ubr-data

echo ""
echo "Step 6: Seeding the database..."
cd ~/ubrnms/UBR-Open-NMS

# Port forward MongoDB in background
kubectl port-forward svc/mongo -n ubr-data 27017:27017 --address 127.0.0.1 &
PF_PID=$!
sleep 5

cd scripts
docker run --rm --network host -v "$(pwd)":/app -w /app node:20-slim sh -c "npm install --no-audit --no-fund --silent && MONGO_URL=mongodb://127.0.0.1:27017 node seed.js"

# Kill port forward
kill $PF_PID 2>/dev/null || true

echo ""
echo "Step 7: Exposing services via NodePort..."
kubectl patch svc ubrnms-frontend -n ubr-platform -p '{"spec":{"type":"NodePort","ports":[{"port":80,"nodePort":30173,"targetPort":80}]}}'
kubectl patch svc ubrnms-api-gateway -n ubr-ingress -p '{"spec":{"type":"NodePort","ports":[{"port":80,"nodePort":30100,"targetPort":80}]}}'

echo ""
echo "Step 8: Configuring firewall..."
sudo ufw allow 30173/tcp 2>/dev/null || echo "UFW not available or already configured"
sudo ufw allow 30100/tcp 2>/dev/null || echo "UFW not available or already configured"

echo ""
echo "Step 9: Verifying deployment..."
kubectl get pods -A

echo ""
echo "Testing API..."
sleep 10
curl -X POST http://localhost:30100/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin@NMS2024!"}' || echo "API not ready yet, may need to wait longer"

echo ""
echo "=================================================="
echo "DEPLOYMENT COMPLETE!"
echo "=================================================="
echo ""
echo "Access URLs:"
echo "  Frontend: http://10.0.150.127:30173"
echo "  API Gateway: http://10.0.150.127:30100"
echo ""
echo "Login Credentials:"
echo "  Username: admin"
echo "  Password: Admin@NMS2024!"
echo ""
echo "Additional users:"
echo "  operator / Operator@NMS2024!"
echo "  noc_operator / NocOp@NMS2024!"
echo "  viewer / Viewer@NMS2024!"
echo ""
echo "=================================================="
