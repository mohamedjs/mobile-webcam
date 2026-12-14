#pragma once

#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <ks.h>
#include <ksproxy.h>
#include <wrl/client.h>
#include <atomic>
#include <mutex>

#include "WebcamoMediaStream.h"

class WebcamoMediaSource final : public IMFMediaSourceEx, public IMFGetService, public IKsControl {
public:
  WebcamoMediaSource();
  ~WebcamoMediaSource();

  HRESULT Initialize();

  // IMFMediaSource
  HRESULT GetCharacteristics(DWORD* pdwCharacteristics) override;
  HRESULT CreatePresentationDescriptor(IMFPresentationDescriptor** ppPresentationDescriptor) override;
  HRESULT Start(IMFPresentationDescriptor* pPresentationDescriptor, const GUID* pguidTimeFormat, const PROPVARIANT* pvarStartPosition) override;
  HRESULT Stop() override;
  HRESULT Pause() override;
  HRESULT Shutdown() override;

  // IMFMediaSourceEx
  HRESULT GetSourceAttributes(IMFAttributes** ppAttributes) override;
  HRESULT GetStreamAttributes(DWORD dwStreamIdentifier, IMFAttributes** ppAttributes) override;
  HRESULT SetD3DManager(IUnknown* pManager) override;

  // IMFMediaEventGenerator
  HRESULT GetEvent(DWORD dwFlags, IMFMediaEvent** ppEvent) override;
  HRESULT BeginGetEvent(IMFAsyncCallback* pCallback, IUnknown* punkState) override;
  HRESULT EndGetEvent(IMFAsyncResult* pResult, IMFMediaEvent** ppEvent) override;
  HRESULT QueueEvent(MediaEventType met, REFGUID guidExtendedType, HRESULT hrStatus, const PROPVARIANT* pvValue) override;

  // IMFGetService
  HRESULT GetService(REFGUID guidService, REFIID riid, LPVOID* ppvObject) override;

  // IKsControl (required minimal implementation by Windows Frame Server)
  HRESULT KsProperty(PKSPROPERTY Property, ULONG PropertyLength, LPVOID PropertyData, ULONG DataLength, ULONG* BytesReturned) override;
  HRESULT KsMethod(PKSMETHOD Method, ULONG MethodLength, LPVOID MethodData, ULONG DataLength, ULONG* BytesReturned) override;
  HRESULT KsEvent(PKSEVENT Event, ULONG EventLength, LPVOID EventData, ULONG DataLength, ULONG* BytesReturned) override;

  // IUnknown
  ULONG STDMETHODCALLTYPE AddRef() override;
  ULONG STDMETHODCALLTYPE Release() override;
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override;

private:
  std::atomic<ULONG> refCount_{ 1 };
  std::mutex mutex_;
  bool shutdown_ = false;

  Microsoft::WRL::ComPtr<IMFMediaEventQueue> eventQueue_;
  Microsoft::WRL::ComPtr<IMFAttributes> sourceAttributes_;
  Microsoft::WRL::ComPtr<IMFPresentationDescriptor> presentationDescriptor_;
  Microsoft::WRL::ComPtr<WebcamoMediaStream> stream_;
};
