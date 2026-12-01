#pragma once

#include "ArduinoJson.h"
#include <mutex>
#include <vector>

#ifndef IOT_GW_USE_WEBUI
#include <esp_http_server.h>
#else
#include "NetworkModule.h"
#include "OpenKNX/Network/Webserver/Webserver.h"
#include "OpenKNX/Network/Webserver/WebRequest.h"
#include "OpenKNX/Network/Webserver/WebResponse.h"
#endif

#include "dali/Master.h"
#include "dali/Frame.h"

// struct async_resp_arg {
//     httpd_handle_t hd;
//     char *buffer;
//     uint16_t len;
//     int fd = -1;
// };

struct wait_resp {
    uint8_t line;
    uint32_t ref;
};

class IotGateway
{
    #ifndef IOT_GW_USE_WEBUI
    httpd_handle_t server = NULL;
    #endif
    std::vector<Dali::Master *> masters;
    // sent/resp werden aus drei Tasks benutzt (Websocket, DALI-Monitor, responseTask)
    std::mutex listLock;
    std::vector<uint32_t> sent;
    std::vector<wait_resp*> resp;
    uint32_t counter;
    uint32_t lastResponseCheck = 0;

    public:
        int fd = -1;

        void setup();
        void addMaster(Dali::Master *master);
        void receivedMonitor(uint8_t line, Dali::Frame frame);
        void handleData(int clientId, OpenKNX::Network::WebSocketFrame* frame);
        
        void generateInfoMessage();

        // zyklisch aus dem DALI-Loop aufrufen (beantwortet Abfragen per daliAnswer)
        void process();

    private:
        void handleIndex(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res);
        void handleAddress(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res);
        void handleSettings(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res);
        void handleMemory(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res);
        void sendJson(JsonDocument &doc, bool appendTimeSignature = true);
        void sendResponse(uint8_t line, uint8_t status);
        void sendAnswer(uint8_t line, uint8_t status, uint8_t answer);
        void sendRawWebsocket(const char *data);
        // #ifdef IOT_GW_USE_WEBUI
        // int pageHandler(const char *uri, WebRequest *req, void *arg);
        // #endif
};