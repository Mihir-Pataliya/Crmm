let exportedApp;

try {
  const { default: app } = await import('../server/index.js');
  exportedApp = app;
} catch (err) {
  console.error('API Initialization Error:', err);
  exportedApp = (req, res) => {
    res.status(500).json({
      error: 'API Initialization Failed',
      message: err.message,
      stack: err.stack,
      name: err.name
    });
  };
}

export default exportedApp;
