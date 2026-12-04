(() => {
  const canvas = document.getElementById("sales-chart");
  const dataNode = document.getElementById("sales-data");
  if (!canvas || !dataNode || typeof Chart === "undefined") return;
  const data = JSON.parse(dataNode.textContent);
  new Chart(canvas, {
    type: "bar",
    data: {
      labels: data.labels,
      datasets: [
        {
          label: "模拟支付销售额（元）",
          data: data.sales.map(Number),
          backgroundColor: "#2B44FF",
          hoverBackgroundColor: "#CCFF00",
          borderColor: "#000000",
          hoverBorderColor: "#000000",
          borderWidth: 2,
          borderSkipped: false,
          borderRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: "#111111" },
          border: { color: "#000000", width: 2 }
        },
        y: {
          beginAtZero: true,
          ticks: { color: "#111111" },
          grid: { color: "rgba(0, 0, 0, 0.12)" },
          border: { color: "#000000", width: 2 }
        }
      },
      plugins: { legend: { display: false } }
    }
  });
  canvas.dataset.ready = "true";
})();
