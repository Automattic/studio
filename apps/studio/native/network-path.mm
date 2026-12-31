#import <Foundation/Foundation.h>
#import <Network/Network.h>
#include <node_api.h>

// The first path update arrives as soon as the monitor starts; this only bounds a monitor that
// never reports.
static const int64_t kPathTimeoutNs = 2 * NSEC_PER_SEC;

struct PathWork {
    napi_async_work work;
    napi_deferred deferred;
    bool constrained;
};

static void Execute(napi_env env, void* data) {
    auto* work = static_cast<PathWork*>(data);
    nw_path_monitor_t monitor = nw_path_monitor_create();
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block bool constrained = false;
    __block bool reported = false;
    nw_path_monitor_set_queue(monitor, dispatch_queue_create("studio.network-path", DISPATCH_QUEUE_SERIAL));
    nw_path_monitor_set_update_handler(monitor, ^(nw_path_t path) {
        if (reported) {
            return;
        }
        reported = true;
        // Low Data Mode on the connection the system routes traffic through.
        constrained = nw_path_is_constrained(path);
        dispatch_semaphore_signal(done);
    });
    nw_path_monitor_start(monitor);
    dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, kPathTimeoutNs));
    nw_path_monitor_cancel(monitor);
    work->constrained = constrained;
}

static void Complete(napi_env env, napi_status status, void* data) {
    auto* work = static_cast<PathWork*>(data);
    napi_value result;
    napi_get_boolean(env, status == napi_ok && work->constrained, &result);
    napi_resolve_deferred(env, work->deferred, result);
    napi_delete_async_work(env, work->work);
    delete work;
}

static napi_value IsConstrained(napi_env env, napi_callback_info info) {
    auto* work = new PathWork{};
    napi_value promise, name;
    napi_create_promise(env, &work->deferred, &promise);
    napi_create_string_utf8(env, "studio:network-path", NAPI_AUTO_LENGTH, &name);
    if (napi_create_async_work(env, nullptr, name, Execute, Complete, work, &work->work) != napi_ok) {
        delete work;
        napi_throw_error(env, nullptr, "Could not create the network path task.");
        return nullptr;
    }
    if (napi_queue_async_work(env, work->work) != napi_ok) {
        napi_delete_async_work(env, work->work);
        delete work;
        napi_throw_error(env, nullptr, "Could not queue the network path task.");
        return nullptr;
    }
    return promise;
}

static napi_value Init(napi_env env, napi_value exports) {
    napi_value isConstrained;
    napi_create_function(env, "isConstrained", NAPI_AUTO_LENGTH, IsConstrained, nullptr, &isConstrained);
    napi_set_named_property(env, exports, "isConstrained", isConstrained);
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
