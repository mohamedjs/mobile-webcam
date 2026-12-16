// Asks macOS to turn the camera extension on or off, from inside the Electron
// main process: only the app that contains the extension, with its own signature
// and entitlement, may ask. Node-API, so no rebuild per Electron version.
//
//   activate(identifier, (state, detail) => {})     deactivate(identifier, ...)
//
// States: 'needs-approval', 'active', 'restart', 'removed', 'failed'.
#import <Foundation/Foundation.h>
#import <SystemExtensions/SystemExtensions.h>
#define NAPI_VERSION 8
#include <node_api.h>
#include <string>

struct Update {
  std::string state;
  std::string detail;
};

@interface WebcamoRequest : NSObject <OSSystemExtensionRequestDelegate>
@property(nonatomic) napi_threadsafe_function notify;
@property(nonatomic) BOOL removing;
@end

// A request outlives the call; its delegate is not retained by the system.
static NSMutableSet<WebcamoRequest *> *pending = [NSMutableSet new];

@implementation WebcamoRequest
- (void)tell:(const char *)state detail:(NSString *)detail {
  napi_call_threadsafe_function(self.notify, new Update{state, detail.UTF8String ?: ""}, napi_tsfn_nonblocking);
}
- (void)end {
  napi_release_threadsafe_function(self.notify, napi_tsfn_release);
  [pending removeObject:self];
}
- (OSSystemExtensionReplacementAction)request:(OSSystemExtensionRequest *)request
                  actionForReplacingExtension:(OSSystemExtensionProperties *)existing
                                withExtension:(OSSystemExtensionProperties *)extension {
  return OSSystemExtensionReplacementActionReplace;
}
- (void)requestNeedsUserApproval:(OSSystemExtensionRequest *)request {
  [self tell:"needs-approval" detail:@""];
}
- (void)request:(OSSystemExtensionRequest *)request didFinishWithResult:(OSSystemExtensionRequestResult)result {
  if (result == OSSystemExtensionRequestWillCompleteAfterReboot) [self tell:"restart" detail:@""];
  else [self tell:self.removing ? "removed" : "active" detail:@""];
  [self end];
}
- (void)request:(OSSystemExtensionRequest *)request didFailWithError:(NSError *)error {
  // The number tells the cases apart: OSSystemExtensionError.h.
  [self tell:"failed" detail:[NSString stringWithFormat:@"%ld %@", (long)error.code, error.localizedDescription]];
  [self end];
}
@end

static void CallJs(napi_env env, napi_value fn, void *, void *data) {
  auto *update = static_cast<Update *>(data);
  if (env != nullptr) {
    napi_value args[2], self;
    napi_get_undefined(env, &self);
    napi_create_string_utf8(env, update->state.c_str(), NAPI_AUTO_LENGTH, &args[0]);
    napi_create_string_utf8(env, update->detail.c_str(), NAPI_AUTO_LENGTH, &args[1]);
    napi_call_function(env, self, fn, 2, args, nullptr);
  }
  delete update;
}

static napi_value Submit(napi_env env, napi_callback_info info, bool removing) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  char identifier[256] = {};
  size_t length = 0;
  napi_valuetype type = napi_undefined;
  if (argc == 2) napi_typeof(env, argv[1], &type);
  if (argc < 2 || type != napi_function
      || napi_get_value_string_utf8(env, argv[0], identifier, sizeof identifier, &length) != napi_ok) {
    napi_throw_type_error(env, nullptr, "expected (identifier, callback)");
    return nullptr;
  }
  napi_value name;
  napi_create_string_utf8(env, "webcamo-activator", NAPI_AUTO_LENGTH, &name);
  napi_threadsafe_function notify;
  if (napi_create_threadsafe_function(env, argv[1], nullptr, name, 0, 1, nullptr, nullptr, nullptr, CallJs, &notify) != napi_ok) {
    napi_throw_error(env, nullptr, "cannot create the callback");
    return nullptr;
  }
  napi_unref_threadsafe_function(env, notify);

  WebcamoRequest *delegate = [WebcamoRequest new];
  delegate.notify = notify;
  delegate.removing = removing;
  [pending addObject:delegate];
  NSString *bundle = @(identifier);
  OSSystemExtensionRequest *request = removing
    ? [OSSystemExtensionRequest deactivationRequestForExtension:bundle queue:dispatch_get_main_queue()]
    : [OSSystemExtensionRequest activationRequestForExtension:bundle queue:dispatch_get_main_queue()];
  request.delegate = delegate;
  [OSSystemExtensionManager.sharedManager submitRequest:request];
  return nullptr;
}

static napi_value Activate(napi_env env, napi_callback_info info) { return Submit(env, info, false); }
static napi_value Deactivate(napi_env env, napi_callback_info info) { return Submit(env, info, true); }

NAPI_MODULE_INIT() {
  napi_property_descriptor props[] = {
    {"activate", nullptr, Activate, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
    {"deactivate", nullptr, Deactivate, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
  };
  napi_define_properties(env, exports, 2, props);
  return exports;
}
