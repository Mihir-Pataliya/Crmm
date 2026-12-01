

require("dotenv").config();

fetch("http://localhost:3001/api/twilio/history", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    }),
})
  .then(async (res) => {
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.message || "API request failed");
    }

    return data;
  })
  .then((data) => {
    console.log("Calls count:", data.calls?.length || 0);
    console.log("Messages count:", data.messages?.length || 0);

    if (data.messages?.length) {
      console.log("First message:", data.messages[0]);
    }

    if (data.calls?.length) {
      console.log("First call:", data.calls[0]);
    }
  })
  .catch(console.error);


  
