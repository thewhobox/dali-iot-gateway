#include "IotGateway.h"

#ifndef IOT_GW_USE_WEBUI
    #include "file_index_html.h"
    #include "file_index_js.h"
    #include "file_index_css.h"
#else
    #include "webassets.h"
#endif

#ifndef IOT_GW_USE_WEBUI
static esp_err_t web_handler(httpd_req_t *req);
#endif
// static esp_err_t ws_handler(httpd_req_t *req);
// static esp_err_t page_handler(const char *uri, httpd_req_t *req, void *arg);

// WebSocket für externe Software -- Pfad darf sich nicht ändern.
static const std::string DALI_WS_URI = "/";

void IotGateway::handleIndex(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res)
{
    std::string html;
    html.reserve(2048);

    html += "<div class='container dali-index'>"
    "<h1>Dali Bus Monitor</h1>"
    "<input type=\"text\" id=\"search\" placeholder=\"Suchen...\" onkeyup=\"filterLogs()\">"
    "<button id=\"clearButton\" onclick=\"clearLogs()\">Clear Logs</button>"
    "<table id=\"logTable\">"
        "<thead>"
            "<tr>"
                "<th>Source</th>"
                "<th>Line</th>"
                "<th>Hex Data</th>"
                "<th>Address</th>"
                "<th style=\"width: auto !important\">Command</th>"
                "<th>Time</th>"
                "<th>Date</th>"
                "<th>Delta (MS)</th>"
            "</tr>"
        "</thead>"
        "<tbody></tbody>"
    "</table>"
    "</div>";
    
    res.setLayout(true);
    res.setActiveMenu("/dali");
    res.send(html.c_str());
}

void IotGateway::handleAddress(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res)
{
    std::string html;
    html.reserve(2048);

    html += "<div class='container dali-address'>"
    "<h1>Dali Bus Addressierung</h1>"
    "<div class=\"scanLayout\">"
    "<fieldset id=\"scanOptions\">"
        "<legend>EVG-Suche</legend>"
        "<div id=\"lineRow\" hidden><label>DALI <select id=\"optLine\"><option value=\"0\">0</option></select></label></div>"
        "<label><input type=\"checkbox\" id=\"optOnlyUnaddressed\"> Nur ohne Kurzadresse</label><br>"
        "<label><input type=\"checkbox\" id=\"optNewRandom\"> Langadresse neu generieren</label><br>"
        "<label><input type=\"checkbox\" id=\"optDeleteShort\"> Kurzadresse löschen</label><br>"
        "<label><input type=\"checkbox\" id=\"optAutoAssign\"> Kurzadressen automatisch setzen</label><br>"
        "<button type=\"button\" id=\"scanButton\">Suche starten</button><br>"
        "<button type=\"button\" id=\"infoButton\" disabled>Infos auslesen</button><br>"
        "<button type=\"button\" id=\"locateStopButton\" hidden>Lokalisieren beenden</button>"
        "<div id=\"scanResult\"></div>"
    "</fieldset>"
    "<table id=\"deviceTable\">"
        "<thead>"
            "<tr>"
                "<th>Langadresse</th>"
                "<th>Kurzadresse</th>"
                "<th>Status</th>"
                "<th>Hersteller</th>"
                "<th>Firmware</th>"
                "<th>Aktion</th>"
            "</tr>"
        "</thead>"
        "<tbody></tbody>"
    "</table>"
    "</div>"
    "</div>";

    res.setLayout(true);
    res.setActiveMenu("/dali-addr");
    res.send(html.c_str());
}

void IotGateway::handleSettings(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res)
{
    // Bewusst knapp: Optionslisten und Parametertabelle baut settings.js auf
    // (kommt aus dem Flash, das HTML hier dagegen belegt Heap).
    std::string html;
    html.reserve(2048);

    html += "<div class='container dali-settings'>"
    "<h1>Dali Einstellungen</h1>"
    "<div class=\"settingsLayout\">"
    "<div class=\"settingsSide\">"
    "<fieldset id=\"settingsTarget\">"
        "<legend>Ziel</legend>"
        "<div id=\"lineRow\" hidden><label>DALI <select id=\"optLine\"><option value=\"0\">Linie 0</option></select></label></div>"
        "<label>Ziel <select id=\"targetType\">"
            "<option value=\"bc\">Broadcast</option>"
            "<option value=\"group\">Gruppe</option>"
            "<option value=\"single\">Einzel-EVG</option>"
        "</select></label>"
        "<label id=\"targetGroupRow\" hidden>Gruppe <select id=\"targetGroup\"></select></label>"
        "<label id=\"targetAddrRow\" hidden>Kurzadresse <select id=\"targetAddr\"></select></label>"
        "<div class=\"ctrlButtons\">"
            "<button type=\"button\" id=\"readButton\" hidden>Auslesen</button>"
            "<button type=\"button\" id=\"writeButton\">Schreiben</button>"
        "</div>"
        "<div id=\"settingsResult\"></div>"
    "</fieldset>"
    "<fieldset id=\"settingsControl\">"
        "<legend>Steuern</legend>"
        "<div class=\"ctrlButtons\">"
            "<button type=\"button\" data-cmd=\"on\">Ein</button>"
            "<button type=\"button\" data-cmd=\"off\">Aus</button>"
            "<button type=\"button\" data-cmd=\"min\">Min</button>"
            "<button type=\"button\" data-cmd=\"max\">Max</button>"
        "</div>"
        "<div class=\"ctrlRow\"><input type=\"number\" id=\"ctrlPercent\" min=\"0\" max=\"100\" step=\"0.1\"> % "
            "<button type=\"button\" data-cmd=\"percent\">Setzen</button></div>"
        "<div class=\"ctrlRow\"><select id=\"ctrlScene\"></select> "
            "<button type=\"button\" data-cmd=\"scene\">Aufrufen</button></div>"
        "<div class=\"ctrlRow\" id=\"ctrlTcRow\" hidden><input type=\"number\" id=\"ctrlTc\" min=\"1000\" max=\"20000\" step=\"50\"> K "
            "<button type=\"button\" data-cmd=\"tc\">Setzen</button></div>"
        "<div class=\"ctrlRow\" id=\"ctrlRgbRow\" hidden><input type=\"color\" id=\"ctrlRgb\" value=\"#ffffff\"> "
            "<button type=\"button\" data-cmd=\"rgb\">Setzen</button></div>"
    "</fieldset>"
    "</div>"
    "<table id=\"settingsTable\">"
        "<thead><tr><th>Parameter</th><th>Wert</th><th></th></tr></thead>"
        "<tbody></tbody>"
    "</table>"
    "</div>"
    "</div>";

    res.setLayout(true);
    res.setActiveMenu("/dali-settings");
    res.send(html.c_str());
}

void IotGateway::handleMemory(OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res)
{
    // Bewusst knapp: Adressliste und Speichertabelle baut memory.js auf
    std::string html;
    html.reserve(1536);

    html += "<div class='container dali-memory'>"
    "<h1>Dali Memory Bank</h1>"
    "<div class=\"memoryLayout\">"
    "<div class=\"memorySide\">"
    "<fieldset id=\"memoryDevice\">"
        "<legend>Ger&auml;t</legend>"
        "<div id=\"lineRow\" hidden><label>DALI <select id=\"optLine\"><option value=\"0\">Linie 0</option></select></label></div>"
        "<label>Kurzadresse <select id=\"memAddr\"></select></label>"
        "<button type=\"button\" id=\"connectButton\">Verbinden</button>"
        "<div id=\"bankRow\" hidden>"
            "<label>Memory Bank <select id=\"bankSelect\"></select></label>"
            "<button type=\"button\" id=\"readBankButton\">Memory Bank auslesen</button>"
            "<div class=\"ctrlButtons\">"
                "<button type=\"button\" id=\"writeBankButton\" disabled>&Auml;nderungen schreiben</button>"
                "<button type=\"button\" id=\"resetBankButton\" disabled>Verwerfen</button>"
            "</div>"
        "</div>"
        "<div id=\"memoryResult\"></div>"
    "</fieldset>"
    "<fieldset id=\"bankInfo\" hidden><legend>Infos</legend><table><tbody></tbody></table></fieldset>"
    "</div>"
    "<table id=\"memoryTable\" hidden>"
        "<thead><tr><th>Adresse</th><th>Hex</th><th>Dez</th><th>ASCII</th><th>Bedeutung</th></tr></thead>"
        "<tbody></tbody>"
    "</table>"
    "</div>"
    "</div>";

    res.setLayout(true);
    res.setActiveMenu("/dali-memory");
    res.send(html.c_str());
}

void IotGateway::setup()
{
    #ifndef IOT_GW_USE_WEBUI
    httpd_uri_t ws = {
        .uri = "/",
        .method = HTTP_GET,
        .handler = ws_handler,
        .user_ctx = this,
        .is_websocket = true
    };

    httpd_uri_t web = {
        .uri = "/dali*",
        .method = HTTP_GET,
        .handler = web_handler,
        .user_ctx = this
    };
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();

    if (httpd_start(&server, &config) == ESP_OK) {
        printf("Registering URI handlers\n");
        httpd_register_uri_handler(server, &ws);
        httpd_register_uri_handler(server, &web);
    } else {
        printf("Failed to start the server\n");
    }
    #else
    openknxNetwork.webserver.addMenuItem("Dali Monitor", "/dali-mon");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-mon", [this](OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res) { handleIndex(req, res); });

    openknxNetwork.webserver.addMenuItem("Dali Adressierung", "/dali-addr");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-addr", [this](OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res) { handleAddress(req, res); });

    openknxNetwork.webserver.addMenuItem("Dali Einstellungen", "/dali-settings");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-settings", [this](OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res) { handleSettings(req, res); });

    openknxNetwork.webserver.addMenuItem("Dali Memory Bank", "/dali-memory");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-memory", [this](OpenKNX::Network::WebRequest& req, OpenKNX::Network::WebResponse& res) { handleMemory(req, res); });

    openknxNetwork.webserver.addStylesheet("/dali-mon.css");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-mon.css", OpenKNX::Network::Webserver::Asset(WebAssets::monitor_css_mime, WebAssets::monitor_css_gz, sizeof(WebAssets::monitor_css_gz)));
    openknxNetwork.webserver.addJavaScript("/dali-mon.js");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-mon.js", OpenKNX::Network::Webserver::Asset(WebAssets::monitor_js_mime, WebAssets::monitor_js_gz, sizeof(WebAssets::monitor_js_gz)));
    
    openknxNetwork.webserver.addStylesheet("/dali-addr.css");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-addr.css", OpenKNX::Network::Webserver::Asset(WebAssets::address_css_mime, WebAssets::address_css_gz, sizeof(WebAssets::address_css_gz)));
    openknxNetwork.webserver.addJavaScript("/dali-addr.js");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-addr.js", OpenKNX::Network::Webserver::Asset(WebAssets::address_js_mime, WebAssets::address_js_gz, sizeof(WebAssets::address_js_gz)));

    openknxNetwork.webserver.addStylesheet("/dali-settings.css");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-settings.css", OpenKNX::Network::Webserver::Asset(WebAssets::settings_css_mime, WebAssets::settings_css_gz, sizeof(WebAssets::settings_css_gz)));
    openknxNetwork.webserver.addJavaScript("/dali-settings.js");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-settings.js", OpenKNX::Network::Webserver::Asset(WebAssets::settings_js_mime, WebAssets::settings_js_gz, sizeof(WebAssets::settings_js_gz)));

    openknxNetwork.webserver.addStylesheet("/dali-memory.css");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-memory.css", OpenKNX::Network::Webserver::Asset(WebAssets::memory_css_mime, WebAssets::memory_css_gz, sizeof(WebAssets::memory_css_gz)));
    openknxNetwork.webserver.addJavaScript("/dali-memory.js");
    openknxNetwork.webserver.addRoute(OpenKNX::Network::WEB_GET, "/dali-memory.js", OpenKNX::Network::Webserver::Asset(WebAssets::memory_js_mime, WebAssets::memory_js_gz, sizeof(WebAssets::memory_js_gz)));

    // Zwei Wege, gleiches JSON-Protokoll:
    //  - "/" für externe Software, unverändert.
    //  - Der gemeinsame UI-Socket der Oberfläche (Key "dali") für die eigenen Seiten.
    //    Dessen Ping/Pong in base.js erkennt einen Verbindungsverlust nach ~3 s, und es
    //    braucht keinen zweiten Socket pro Tab. Die Info-Nachricht fordern die Seiten
    //    dort selbst an ({"type":"info"}): der Socket ist offen, bevor deren Skripte lauschen.
    openknxNetwork.webserver.addSocket(DALI_WS_URI,
        [this](int clientId, OpenKNX::Network::WebSocketFrame* f) {
            printf("Received websocket message from client %d: %.*s\n", clientId, f->length, f->data);
            handleData(clientId, f);
        },
        [this](int clientId, bool connected) {
            printf("Websocket client %d %s\n", clientId, connected ? "connected" : "disconnected");
            if(connected)
            {
                generateInfoMessage();
            }
        }
    );

    openknxNetwork.webserver.ui.receiveMessage([this](const char* key, const char* data, size_t len) {
        if (strcmp(key, "dali") != 0 || len == 0) return;
        printf("Received dali message: %.*s\n", (int)len, data);
        OpenKNX::Network::WebSocketFrame f{(uint8_t*)data, (int)len, false};
        handleData(-1, &f);
    });

    // openknxNetwork.webserver.addHandler(ws);
    // WebserverPage _page = {
    //     .uri = "/dali",
    //     .name = "Dali Monitor",
    //     .handler = [this](const char *uri, WebRequest *req, void *arg) { return this->pageHandler(uri, req, arg); },
    //     .arg = (void*)this
    // };
    // openknxNetwork.webserver.addPage(_page);
    // // openknxNetwork.webserver.addStaticFile("/dali", "text/html", file_index_html, file_index_html_len);
    // openknxNetwork.webserver.addStaticFile("/dali.css", "text/css", file_index_css, file_index_css_len);
    // openknxNetwork.webserver.addStaticFile("/dali.js", "application/javascript", file_index_js, file_index_js_len);
    #endif

}

// Wird zyklisch aus dem DALI-Loop-Task aufgerufen. Früher eine eigene Task mit
// 8 KB Stack, von dem nur ~1,8 KB genutzt wurden - bei ~13 KB freiem Heap zu teuer.
void IotGateway::process()
{
    // Wie zuvor in der Task: höchstens alle 10 ms nachsehen
    if(millis() - lastResponseCheck < 10)
        return;
    lastResponseCheck = millis();

    wait_resp *wresp = nullptr;
    {
        std::lock_guard<std::mutex> guard(listLock);
        if(resp.size() > 0)
            wresp = resp.front();
    }
    if(wresp == nullptr)
        return;

    Dali::Response r = masters[wresp->line]->getResponse(wresp->ref);

    if(r.state == Dali::ResponseState::WAITING || r.state == Dali::ResponseState::SENT)
        return;

    if(r.state == Dali::ResponseState::RECEIVED)
    {
        // Mehrere Antworten gleichzeitig (z.B. COMPARE) ergeben einen Framing Error
        if(r.frame.flags & DALI_FRAME_ERROR)
            sendAnswer(wresp->line, 63, 0);
        else
            sendAnswer(wresp->line, 8, r.frame.data & 0xFF);
    }
    else if(r.state == Dali::ResponseState::NO_ANSWER)
    {
        sendAnswer(wresp->line, 0, 0);
    }

    {
        std::lock_guard<std::mutex> guard(listLock);
        resp.erase(resp.begin());
    }
    delete wresp;
}

// #ifdef IOT_GW_USE_WEBUI
// static void ws_async_send(void *arg)
// {
//     httpd_ws_frame_t ws_pkt;
//     struct async_resp_arg *resp_arg = (async_resp_arg*)arg;
    
//     memset(&ws_pkt, 0, sizeof(httpd_ws_frame_t));
//     ws_pkt.payload = (uint8_t*)resp_arg->buffer;
//     ws_pkt.len = resp_arg->len;
//     ws_pkt.type = HTTPD_WS_TYPE_TEXT;

//     if(resp_arg->fd == -1)
//     {
//         static size_t max_clients = CONFIG_LWIP_MAX_LISTENING_TCP;
//         size_t fds = max_clients;
//         int client_fds[max_clients];

//         esp_err_t ret = httpd_get_client_list(resp_arg->hd, &fds, client_fds);

//         if (ret != ESP_OK) {
//             free(resp_arg->buffer);
//             free(resp_arg);
//             return;
//         }

//         for (int i = 0; i < fds; i++) {
//             int client_info = httpd_ws_get_fd_info(resp_arg->hd, client_fds[i]);
//             if (client_info == HTTPD_WS_CLIENT_WEBSOCKET) {
//                 httpd_ws_send_frame_async(resp_arg->hd, client_fds[i], &ws_pkt);
//             }
//         }
//     } else {
//         httpd_ws_send_frame_async(resp_arg->hd, resp_arg->fd, &ws_pkt);
//     }

//     free(resp_arg->buffer);
//     free(resp_arg);
// }
// #endif

void IotGateway::addMaster(Dali::Master *master)
{
    uint8_t index = masters.size();
    printf("Adding master %d\n", index);
    masters.push_back(master);
    master->registerMonitor([this, index](Dali::Frame frame) {
        this->receivedMonitor(index, frame);
    });
}

#ifndef IOT_GW_USE_WEBUI
static esp_err_t web_handler(httpd_req_t *req)
{
    if(strcmp(uri, "/dali") == 0)
    {
        httpd_resp_set_type(req, "text/html");
        httpd_resp_set_status(req, "200 OK");
        //httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
        httpd_resp_send(req, file_index_html, file_index_html_len);
        return ESP_OK;
    }
    else if(strcmp(uri, "/dali.css") == 0)
    {
        httpd_resp_set_type(req, "text/css");
        httpd_resp_set_status(req, "200 OK");
        //httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
        httpd_resp_send(req, file_index_css, file_index_css_len);
        return ESP_OK;
    }
    else if(strcmp(uri, "/dali.js") == 0)
    {
        httpd_resp_set_type(req, "application/javascript");
        httpd_resp_set_status(req, "200 OK");
        //httpd_resp_set_hdr(req, "Content-Encoding", "gzip");
        httpd_resp_send(req, file_index_js, file_index_js_len);
        return 0;
    }

    httpd_resp_send_404(req);
    return ESP_FAIL;
}
#endif

// static esp_err_t ws_handler(httpd_req_t *req)
// {
//     IotGateway *gw = (IotGateway *)req->user_ctx;

//     if(req->method == HTTP_GET)
//     {
//         char *host = NULL;
//         char *upgrade = NULL;
//         size_t buf_len;
//         buf_len = httpd_req_get_hdr_value_len(req, "Host") + 1;
//         if (buf_len > 1)
//         {
//             host = (char*)malloc(buf_len);
//             if (httpd_req_get_hdr_value_str(req, "Host", host, buf_len) != ESP_OK)
//             {
//                 /* if something is wrong we just 0 the whole memory */
//                 memset(host, 0x00, buf_len);
//             }
//         }
//         if(host == NULL)
//         {
//             httpd_resp_set_status(req, "400 Bad Request");
//             httpd_resp_send(req, NULL, 0);
//             return ESP_ERR_NOT_FOUND;
//         }

//         buf_len = httpd_req_get_hdr_value_len(req, "Upgrade") + 1;
//         if (buf_len > 1)
//         {
//             upgrade = (char*)malloc(buf_len);
//             if (httpd_req_get_hdr_value_str(req, "Upgrade", upgrade, buf_len) != ESP_OK)
//             {
//                 /* if something is wrong we just 0 the whole memory */
//                 memset(upgrade, 0x00, buf_len);
//             }
//         }

//         /* this is no websocket so we redirect it to the startpage */
//         if(upgrade == NULL)
//         {
//             httpd_resp_set_status(req, "302 Found");
//             char *redirect_url = NULL;
//             #ifndef IOT_GW_USE_WEBUI
//             asprintf(&redirect_url, "http://%s/dali", host);
//             #else
//             asprintf(&redirect_url, "http://%s%s", host, openknxNetwork.webserver.getBaseUri());
//             #endif
//             httpd_resp_set_hdr(req, "Location", redirect_url);
//             httpd_resp_send(req, NULL, 0);

//             free(redirect_url);
//             if(host != NULL)
//                 free(host);
//             return ESP_ERR_NOT_ALLOWED;
//         }

//         printf("Got new Websocket from %s\n", host);
//         free(host);
//         free(upgrade);
//         gw->fd = httpd_req_to_sockfd(req);
//         gw->generateInfoMessage();
//         return ESP_OK;
//     }

//     httpd_ws_frame_t ws_pkt;
//     uint8_t *buf = NULL;
//     memset(&ws_pkt, 0, sizeof(httpd_ws_frame_t));
//     ws_pkt.type = HTTPD_WS_TYPE_TEXT;
//     /* Set max_len = 0 to get the frame len */
//     esp_err_t ret = httpd_ws_recv_frame(req, &ws_pkt, 0);
//     if (ret != ESP_OK) {
//         printf("ws_handler: httpd_ws_recv_frame failed to get frame len with %d\n", ret);
//         return ret;
//     }
    
//     if (ws_pkt.len) {
//         /* ws_pkt.len + 1 is for NULL termination as we are expecting a string */
//         buf = (uint8_t*)calloc(1, ws_pkt.len + 1);
//         if (buf == NULL) {
//             printf("ws_handler: Failed to calloc memory for buf\n");
//             return ESP_ERR_NO_MEM;
//         }
//         ws_pkt.payload = buf;
//         /* Set max_len = ws_pkt.len to get the frame payload */
//         ret = httpd_ws_recv_frame(req, &ws_pkt, ws_pkt.len);
//         if (ret != ESP_OK) {
//             printf("ws_handler: httpd_ws_recv_frame failed with %d\n", ret);
//             free(buf);
//             return ret;
//         }

//         // Only TEXT frames carry JSON; ignore control/binary frames so the
//         // JSON parser doesn't see e.g. a ping payload as garbled "input".
//         if (ws_pkt.type != HTTPD_WS_TYPE_TEXT) {
//             free(buf);
//             return ESP_OK;
//         }

//         gw->handleData(req, ws_pkt.payload);
//     }
//     free(buf);
//     return ret;
// }

void IotGateway::handleData(int clientId, OpenKNX::Network::WebSocketFrame* f)
{
    
    JsonDocument doc;
    // Payload ist nicht nullterminiert -> Länge explizit übergeben
    DeserializationError error = deserializeJson(doc, (const char*)f->data, (size_t)f->length);
    if (error)
    {
        Serial.print(F("deserializeJson() failed: "));
        Serial.println(error.c_str());
        return;
    }
    // printf("Received: %s\n", doc["type"].as<String>());

    uint8_t line = doc["data"]["line"];

    // {"data":
    //     {"daliData":[255,6],"line":0,"mode":
    //         {"priority":4,"sendTwice":false,"waitForAnswer":false},
    //     "numberOfBits":16},
    // "type":"daliFrame"}

    if (doc["type"] == "info")
    {
        generateInfoMessage();
        return;
    }

    if (doc["type"] != "daliFrame")
        return; // we only handle dali frames

    if(line >= masters.size()) {
        sendResponse(line, 5);
        return;
    }

    Dali::Frame frame;
    frame.size = doc["data"]["numberOfBits"];
    frame.flags = DALI_FRAME_FORWARD;

    JsonArray bytes = doc["data"]["daliData"].as<JsonArray>();
    uint8_t index = 0;
    for (JsonVariant value : bytes) {
        frame.data = (frame.data << 8) | value.as<uint8_t>();
        index++;
    }

    bool waitForAnswer = doc["data"]["mode"]["waitForAnswer"];
    bool sendTwice = doc["data"]["mode"]["sendTwice"];

    // Hinweis: listLock nicht um sendRaw() halten. receivedMonitor() läuft unter dem
    // Master-Lock und nimmt dann listLock -> umgekehrte Reihenfolge wäre ein Deadlock.
    // Das Echo kommt frühestens nach einer Frame-Dauer (>10 ms), also nach dem push_back.
    uint32_t ref = masters[line]->sendRaw(frame, waitForAnswer);
    {
        std::lock_guard<std::mutex> guard(listLock);
        sent.push_back(ref);
    }
    if(sendTwice)
    {
        ref = masters[line]->sendRaw(frame, waitForAnswer);
        std::lock_guard<std::mutex> guard(listLock);
        sent.push_back(ref);
    }

    if(waitForAnswer)
    {
        printf("Waiting for answer on line %d with ref %u\n", line, ref);
        wait_resp *wresp = new wait_resp();
        wresp->line = line;
        wresp->ref = ref;
        std::lock_guard<std::mutex> guard(listLock);
        resp.push_back(wresp);
    }
}

void IotGateway::receivedMonitor(uint8_t line, Dali::Frame frame)
{
    if(frame.flags & DALI_FRAME_ECHO && frame.flags & DALI_FRAME_FORWARD)
    {
        bool found = false;
        {
            std::lock_guard<std::mutex> guard(listLock);
            for(size_t i = 0; i < sent.size();)
            {
                if(!found && sent[i] == frame.ref)
                {
                    sent.erase(sent.begin() + i);
                    found = true;
                    continue;
                }
                // ref ist ein micros()-Zeitstempel. Frames ohne Echo (z.B. Kollision)
                // würden sonst für immer in der Liste bleiben.
                if(micros() - sent[i] > 5000000)
                {
                    sent.erase(sent.begin() + i);
                    continue;
                }
                i++;
            }
        }
        if(found)
            sendResponse(line, 0);
    }

    // Der UI-Socket ist auf jeder Seite offen. Ohne Client kein JSON bauen, und bei
    // voller Sendequeue lieber ein Monitor-Frame verwerfen als einen Client abhängen
    // (wie der KNX-Gruppenmonitor). Antworten oben sind davon nicht betroffen.
    auto& webserver = openknxNetwork.webserver;
    if (!webserver.ui.hasClients() && !webserver.hasClients(DALI_WS_URI))
        return;
    if (webserver.txFree() < webserver.txCapacity() / 4)
        return;

    JsonDocument doc;
    doc["type"] = "daliMonitor";
    doc["data"]["tick_us"] = 86454; // TODO set this correct
    doc["data"]["timestamp"] = frame.timestamp / 1000000.0;
    doc["data"]["bits"] = frame.size;
    doc["data"]["line"] = line;
    doc["data"]["isEcho"] = (frame.flags & DALI_FRAME_ECHO) ? true : false;

    uint8_t indexStart = 1;
    if(frame.size == 32)
        indexStart = 0;
    else if(frame.size == 16)
        indexStart = 2;
    else if(frame.size == 8)
        indexStart = 3;

    for(uint8_t i = indexStart; i < 4; i++)
    {
        uint8_t data = (frame.data >> ((3 - i)*8)) & 0xFF;
        doc["data"]["data"].add(data);
    }

    if(frame.flags & DALI_FRAME_ERROR)
        doc["data"]["framingError"] = true;

    sendJson(doc);
}

void IotGateway::sendJson(JsonDocument &doc, bool appendTimeSignature)
{
    if(appendTimeSignature)
    {
        doc["timeSignature"]["timestamp"] = esp_timer_get_time() / 1000000.0;
        doc["timeSignature"]["counter"] = counter++;
    }
    String jsonString;
    serializeJson(doc, jsonString);
    sendRawWebsocket(jsonString.c_str());
}

/*
0 Der Befehl wurde an den DALI Bus gesendet.
1 Der Befehl wurde aufgrund der Spannungsversorgung des DALI Bus nicht gesendet.
2 Der Befehl wurde aufgrund des DALI Initialize Modus nicht gesendet.
3 Der Befehl wurde aufgrund des DALI Quiescent Modus nicht gesendet.
4 Der Sendepuffer des DALI Interface ist voll.
5 Das DALI Interface unterstützt die angeforderte Linie nicht.
6 Der Befehl enthält einen Syntax-Fehler.
7 Der Befehl wurde aufgrund eines aktiven Makros nicht gesendet.
61 Der Befehl wurde aufgrund einer Kollision am DALI Bus nicht gesendet.
62 Der Befehl wurde aufgrund eines DALI Bus Fehlers nicht gesendet.
63 Der Befehl wurde aufgrund einer Zeitüberschreitung nicht gesendet.
100 Das DALI Interface hat keine Antwort zurückgegeben
*/
void IotGateway::sendResponse(uint8_t line, uint8_t status)
{
    JsonDocument doc;
    doc["type"] = "daliFrame";
    doc["data"]["line"] = line;
    doc["data"]["result"] = status;

    sendJson(doc, false);
}

/*
0 keine Antwort
8 antwort
63 framing error
*/
void IotGateway::sendAnswer(uint8_t line, uint8_t status, uint8_t answer)
{
    JsonDocument doc;
    doc["type"] = "daliAnswer";
    doc["data"]["line"] = line;
    doc["data"]["result"] = status;
    doc["data"]["daliData"] = answer;

    sendJson(doc, false);
}

void IotGateway::sendRawWebsocket(const char *data)
{
    printf("Sending websocket message: %s\n", data);
    // An beide Wege: externe Software auf "/" und die eigenen Seiten auf dem UI-Socket.
    // Beide Aufrufe reihen nur ein; ohne Client auf dem jeweiligen Weg passiert nichts.
    auto& webserver = openknxNetwork.webserver;
    if (webserver.hasClients(DALI_WS_URI))
        webserver.sendWebsocketMessage(DALI_WS_URI, data);
    webserver.ui.sendMessage("dali", data);
    // struct async_resp_arg *resp_arg = (struct async_resp_arg *)malloc(sizeof(struct async_resp_arg));

    // // Avoid NULL deref crash if heap is exhausted.
    // if (resp_arg == NULL)
    // {
    //     fd = -1;
    //     return;
    // }

    // #ifndef IOT_GW_USE_WEBUI
    // resp_arg->hd = &server; // the httpd handle
    // #else
    // //resp_arg->hd = openknxNetwork.webserver.getServerHandle(); // the httpd handle
    // #endif

    // uint32_t length = strlen(data);
    // resp_arg->len = length;
    // char* buffer = (char*)malloc(length+1);
    // if (buffer == NULL)
    // {
    //     free(resp_arg);
    //     fd = -1;
    //     return;
    // }
    // memset(buffer, 0, length+1);
    // memcpy(buffer, data, length);
    // resp_arg->buffer = buffer; // a malloc'ed buffer to transmit
    // resp_arg->fd = fd;
    // fd = -1;

    // If the httpd work queue is full, the item is dropped — without this
    // check resp_arg + buffer would leak forever.
    // esp_err_t qret = httpd_queue_work(resp_arg->hd, ws_async_send, resp_arg);
    // if (qret != ESP_OK)
    // {
    //     free(resp_arg->buffer);
    //     free(resp_arg);
    // }
}

void IotGateway::generateInfoMessage()
{
    JsonDocument doc;
    doc["type"] = "info";
    doc["data"]["name"] = "dali-iot";
    doc["data"]["version"] = "v1.2.0/1.0.0";
    doc["data"]["tier"] = "plus";
    doc["data"]["emergencyLight"] = false;
    doc["data"]["errors"] = JsonObject();
    doc["data"]["descriptor"]["lines"] = masters.size();
    doc["data"]["descriptor"]["bufferSize"] = 32;
    doc["data"]["descriptor"]["tickResolution"] = 1978; // TODO what does this?
    doc["data"]["descriptor"]["maxYnFrameSize"] = 32;
    doc["data"]["descriptor"]["deviceListSpecifier"] = true;
    doc["data"]["descriptor"]["protocolVersion"] = "3.0";
    //doc["data"]["device"]["serial"] = 1234567890;
    doc["data"]["device"]["gtin"] = 9010342013607;
    doc["data"]["device"]["pcb"] = "9a";
    doc["data"]["device"]["articleNumber"] = 89453886;
    doc["data"]["device"]["articleInfo"] = "";
    doc["data"]["device"]["productionYear"] = 2024;
    doc["data"]["device"]["productionWeek"] = 31;

    counter = 0;
    sendJson(doc);
}